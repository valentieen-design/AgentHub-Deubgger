package main

import (
  "encoding/json"
  "archive/tar"
  "compress/gzip"
  "context"
  "os"
  "net/http/httptest"
  "net/http"
  "path/filepath"
  "testing"
)

func TestCanonicalJSONSortsNestedKeys(t *testing.T) {
  a:=map[string]any{"z":1,"a":map[string]any{"y":2,"b":3}}
  b:=map[string]any{"a":map[string]any{"b":3,"y":2},"z":1}
  if string(canonical(a))!=string(canonical(b)){t.Fatal("canonical encoding is not stable")}
}
func TestRequestDigestMatchesImmutableIntentNotWorkerIdentity(t *testing.T) {
  r:=Request{TenantID:"t",ApprovalID:"a",ResourceID:"r",ExecutionID:"e",WorkerID:"worker-a",SourceRevision:"abc",SourceBundleURL:"https://artifact.example/bundle.tgz",SourceBundleSHA256:"hash",ImageDigest:"sha256:image",Operation:"test",Limits:Limits{CPUMillis:100,MemoryMiB:128,PIDs:16,TimeoutSeconds:10,DiskMiB:128}}
  one:=requestDigest(r); r.WorkerID="worker-b"
  if one!=requestDigest(r){t.Fatal("worker identity must not change immutable request digest")}
  r.Operation="build"; if one==requestDigest(r){t.Fatal("operation must be bound into request digest")}
}
func TestArchiveRejectsTraversalAndLinks(t *testing.T) {
  for _,tc:=range []struct{name string; header tar.Header}{{"traversal",tar.Header{Name:"../escape",Typeflag:tar.TypeReg,Mode:0600,Size:1}},{"symlink",tar.Header{Name:"link",Typeflag:tar.TypeSymlink,Linkname:"/etc/passwd",Mode:0777}}} {
    t.Run(tc.name,func(t *testing.T){
      dir:=t.TempDir(); archive:=filepath.Join(dir,"x.tgz"); f,e:=os.Create(archive);if e!=nil{t.Fatal(e)}
      gz:=gzip.NewWriter(f);tw:=tar.NewWriter(gz);if e=tw.WriteHeader(&tc.header);e!=nil{t.Fatal(e)}
      if tc.header.Size>0{_,_=tw.Write([]byte("x"))};_ = tw.Close();_ = gz.Close();_ = f.Close()
      if e=extractTarGz(archive,filepath.Join(dir,"out"),1024);e==nil{t.Fatal("expected unsafe archive rejection")}
    })
  }
}
func TestArchiveExtractsRegularFilesOnly(t *testing.T) {
  dir:=t.TempDir(); archive:=filepath.Join(dir,"x.tgz"); f,e:=os.Create(archive);if e!=nil{t.Fatal(e)}
  gz:=gzip.NewWriter(f);tw:=tar.NewWriter(gz);body:=[]byte("source")
  if e=tw.WriteHeader(&tar.Header{Name:"src/main.go",Typeflag:tar.TypeReg,Mode:0600,Size:int64(len(body))});e!=nil{t.Fatal(e)}
  _,_=tw.Write(body);_ = tw.Close();_ = gz.Close();_ = f.Close()
  out:=filepath.Join(dir,"out");if e=extractTarGz(archive,out,1024);e!=nil{t.Fatal(e)}
  got,e:=os.ReadFile(filepath.Join(out,"src/main.go"));if e!=nil||string(got)!="source"{t.Fatalf("unexpected extraction: %q %v",got,e)}
}

func TestRootfsTreeHashDetectsContentChanges(t *testing.T) {
  root:=t.TempDir(); file:=filepath.Join(root,"entrypoint"); if e:=os.WriteFile(file,[]byte("trusted"),0500);e!=nil{t.Fatal(e)}
  one,e:=treeHash(root);if e!=nil{t.Fatal(e)};two,e:=treeHash(root);if e!=nil{t.Fatal(e)}
  if one!=two{t.Fatal("rootfs hash is not deterministic")}
  if e=os.Chmod(file,0600);e!=nil{t.Fatal(e)}; if e=os.WriteFile(file,[]byte("modified"),0600);e!=nil{t.Fatal(e)}
  three,e:=treeHash(root);if e!=nil{t.Fatal(e)};if one==three{t.Fatal("rootfs hash did not detect modification")}
}

func TestCleanupStaleJobsRemovesInterruptedWorkspacesAndTemps(t *testing.T) {
  state:=t.TempDir()
  stale:=filepath.Join(state,"job-abandoned","rootfs")
  if e:=os.MkdirAll(stale,0700);e!=nil{t.Fatal(e)}
  if e:=os.WriteFile(filepath.Join(state,"stale.tmp"),[]byte("partial"),0600);e!=nil{t.Fatal(e)}
  if e:=os.WriteFile(filepath.Join(state,"execution.json"),[]byte("{}"),0600);e!=nil{t.Fatal(e)}
  if e:=cleanupStaleJobs(state);e!=nil{t.Fatal(e)}
  if _,e:=os.Stat(filepath.Join(state,"job-abandoned"));!os.IsNotExist(e){t.Fatal("stale job directory remains")}
  if _,e:=os.Stat(filepath.Join(state,"stale.tmp"));!os.IsNotExist(e){t.Fatal("stale temp file remains")}
  if _,e:=os.Stat(filepath.Join(state,"execution.json"));e!=nil{t.Fatal("execution ledger was removed")}
}
func TestRunnerValidationRejectsWeakIsolationAndOversizedHostLimits(t *testing.T) {
  server:=Server{image:"sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}
  req:=Request{
    TenantID:"11111111-1111-4111-8111-111111111111",ApprovalID:"22222222-2222-4222-8222-222222222222",
    ExecutionID:"44444444-4444-4444-8444-444444444444",WorkerID:"worker",ResourceID:"run:approved",
    SourceRevision:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",SourceBundleSHA256:"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    ImageDigest:server.image,Operation:"test",Limits:Limits{CPUMillis:1000,MemoryMiB:512,PIDs:64,TimeoutSeconds:120,DiskMiB:512},
    Isolation:Isolation{Profile:"agenthub-untrusted-v1",NetworkEgress:false,ReadOnlyRootFilesystem:false,HostMounts:false,Privileged:false,AllCapabilitiesDropped:true},
  }
  if e:=server.validate(req);e!=nil{t.Fatalf("valid request rejected: %v",e)}
  req.Isolation.NetworkEgress=true
  if e:=server.validate(req);e==nil{t.Fatal("weak isolation profile accepted")}
  req.Isolation.NetworkEgress=false;req.Limits.MemoryMiB=8192
  if e:=server.validate(req);e==nil{t.Fatal("unbounded memory limit accepted")}
}

func TestExecutionStatusEndpointIsTenantScoped(t *testing.T) {
  const executionID="44444444-4444-4444-8444-444444444444"
  const tenantID="11111111-1111-4111-8111-111111111111"
  s:=Server{token:"runner-test-token-at-least-32-bytes",records:map[string]Record{
    executionID:{TenantID:tenantID,Digest:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",State:"unknown"},
  }}
  req:=httptest.NewRequest("GET","/v1/executions/"+executionID+"?tenantId="+tenantID,nil)
  req.Header.Set("Authorization","Bearer "+s.token)
  res:=httptest.NewRecorder();s.handler(res,req)
  if res.Code!=200{t.Fatalf("expected 200, got %d: %s",res.Code,res.Body.String())}
  var body map[string]any;if e:=json.Unmarshal(res.Body.Bytes(),&body);e!=nil{t.Fatal(e)}
  if body["state"]!="unknown"||body["tenantId"]!=tenantID{t.Fatalf("unexpected status response: %#v",body)}
  req=httptest.NewRequest("GET","/v1/executions/"+executionID+"?tenantId=22222222-2222-4222-8222-222222222222",nil)
  req.Header.Set("Authorization","Bearer "+s.token)
  res=httptest.NewRecorder();s.handler(res,req)
  if res.Code!=404{t.Fatalf("cross-tenant status leaked: %d",res.Code)}
}

func TestExecutionStatusRouteIsRegisteredOnServeMux(t *testing.T) {
  const executionID="44444444-4444-4444-8444-444444444444"
  const tenantID="11111111-1111-4111-8111-111111111111"
  s:=Server{token:"runner-test-token-at-least-32-bytes",records:map[string]Record{
    executionID:{TenantID:tenantID,Digest:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",State:"completed"},
  }}
  mux:=http.NewServeMux()
  mux.HandleFunc("/v1/executions",s.handler)
  mux.HandleFunc("/v1/executions/",s.handler)
  req:=httptest.NewRequest("GET","/v1/executions/"+executionID+"?tenantId="+tenantID,nil)
  req.Header.Set("Authorization","Bearer "+s.token)
  res:=httptest.NewRecorder();mux.ServeHTTP(res,req)
  if res.Code!=200 { t.Fatalf("status route was not served: %d %s",res.Code,res.Body.String()) }
}

func TestIsolatedRunCommandForcesNetworkNone(t *testing.T) {
  cmd:=newIsolatedRunCommand(context.Background(),"/usr/bin/runsc","/var/lib/agenthub-runner/job-1","44444444-4444-4444-8444-444444444444")
  want:=[]string{"--network=none","run","--bundle","/var/lib/agenthub-runner/job-1","44444444-4444-4444-8444-444444444444"}
  if len(cmd.Args)!=len(want)+1 { t.Fatalf("unexpected command args: %#v",cmd.Args) }
  for i,v:=range want { if cmd.Args[i+1]!=v { t.Fatalf("arg %d = %q, want %q",i,cmd.Args[i+1],v) } }
}
