package main

import (
  "archive/tar"
  "compress/gzip"
  "os"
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
