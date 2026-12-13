package main

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

type Limits struct { CPUMillis int `json:"cpuMillis"`; MemoryMiB int `json:"memoryMiB"`; PIDs int `json:"pids"`; TimeoutSeconds int `json:"timeoutSeconds"`; DiskMiB int `json:"diskMiB"` }
type Isolation struct { Profile string `json:"profile"`; NetworkEgress bool `json:"networkEgress"`; ReadOnlyRootFilesystem bool `json:"readOnlyRootFilesystem"`; HostMounts bool `json:"hostMounts"`; Privileged bool `json:"privileged"`; AllCapabilitiesDropped bool `json:"allCapabilitiesDropped"` }
type Request struct {
	TenantID string `json:"tenantId"`; ApprovalID string `json:"approvalId"`; ResourceID string `json:"resourceId"`
	ExecutionID string `json:"executionId"`; WorkerID string `json:"workerId"`; SourceRevision string `json:"sourceRevision"`
	SourceBundleURL string `json:"sourceBundleUrl"`; SourceBundleSHA256 string `json:"sourceBundleSha256"`
	ImageDigest string `json:"imageDigest"`; Operation string `json:"operation"`; ExecutionDigest string `json:"executionDigest"`
	Limits Limits `json:"limits"`
	Isolation Isolation `json:"isolation"`
}
type Attestation struct {
	ApprovalID string `json:"approvalId"`; ResourceID string `json:"resourceId"`; ExecutionDigest string `json:"executionDigest"`
	WorkerID string `json:"workerId"`; ExecutionID string `json:"executionId"`; TenantID string `json:"tenantId"`
	SourceRevision string `json:"sourceRevision"`; SourceBundleSHA256 string `json:"sourceBundleSha256"`
	ImageDigest string `json:"imageDigest"`; Operation string `json:"operation"`; StartedAt string `json:"startedAt"`
	FinishedAt string `json:"finishedAt"`; ExitCode int `json:"exitCode"`; StdoutSHA256 string `json:"stdoutSha256"`
	StderrSHA256 string `json:"stderrSha256"`; SandboxProfile string `json:"sandboxProfile"`
	NetworkEgress bool `json:"networkEgress"`; ReadOnlyRootFilesystem bool `json:"readOnlyRootFilesystem"`
	HostMounts bool `json:"hostMounts"`; Privileged bool `json:"privileged"`; AllCapabilitiesDropped bool `json:"allCapabilitiesDropped"`
}
type Response struct { Attestation Attestation `json:"attestation"`; Signature string `json:"signature"` }
type Record struct { TenantID string `json:"tenantId"`; Digest string `json:"digest"`; State string `json:"state"`; Response *Response `json:"response,omitempty"`; UpdatedAt string `json:"updatedAt"` }
type Server struct { token, key, image, rootfs, rootfsHash, state, runsc string; hosts map[string]bool; maxBundle int64; mu sync.Mutex; records map[string]Record; slots chan struct{} }

var shaRE=regexp.MustCompile(`^[a-f0-9]{64}$`)
var revRE=regexp.MustCompile(`^[a-fA-F0-9]{40,64}$`)
var uuidRE=regexp.MustCompile("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$")

func canonical(v any) []byte {
	switch x:=v.(type) {
	case map[string]any:
		keys:=make([]string,0,len(x)); for k:=range x { keys=append(keys,k) }; sort.Strings(keys)
		var b strings.Builder; b.WriteByte('{'); for i,k:=range keys { if i>0 { b.WriteByte(',') }; kb,_:=json.Marshal(k); b.Write(kb); b.WriteByte(':'); b.Write(canonical(x[k])) }; b.WriteByte('}'); return []byte(b.String())
	case []any:
		var b strings.Builder; b.WriteByte('['); for i,e:=range x { if i>0 { b.WriteByte(',') }; b.Write(canonical(e)) }; b.WriteByte(']'); return []byte(b.String())
	default: b,_:=json.Marshal(v); return b
	}
}
func digest(v any) string { h:=sha256.Sum256(canonical(v)); return hex.EncodeToString(h[:]) }
func requestDigest(r Request) string {
  return digest(map[string]any{
    "tenantId":r.TenantID,"approvalId":r.ApprovalID,"resourceId":r.ResourceID,
    "executionId":r.ExecutionID,"sourceRevision":r.SourceRevision,
    "sourceBundleUrl":r.SourceBundleURL,"sourceBundleSha256":r.SourceBundleSHA256,
    "imageDigest":r.ImageDigest,"operation":r.Operation,
    "limits":map[string]any{"cpuMillis":r.Limits.CPUMillis,"memoryMiB":r.Limits.MemoryMiB,"pids":r.Limits.PIDs,"timeoutSeconds":r.Limits.TimeoutSeconds,"diskMiB":r.Limits.DiskMiB},
  })
}
func (s *Server) sign(a Attestation) string { b,_:=json.Marshal(a); var v any; _=json.Unmarshal(b,&v); mac:=hmac.New(sha256.New,[]byte(s.key)); mac.Write(canonical(v)); return hex.EncodeToString(mac.Sum(nil)) }
type cappedBuffer struct { b strings.Builder; max int }
func (c *cappedBuffer) Write(p []byte)(int,error){ remaining:=c.max-c.b.Len(); if remaining>0 { if remaining>len(p){remaining=len(p)}; _,_=c.b.Write(p[:remaining]) }; return len(p),nil }
func publicIP(ip net.IP) bool { return ip!=nil && !ip.IsPrivate() && !ip.IsLoopback() && !ip.IsLinkLocalUnicast() && !ip.IsLinkLocalMulticast() && !ip.IsUnspecified() && !ip.IsMulticast() }
func safeHTTPClient(host string) *http.Client {
	dialer:=&net.Dialer{Timeout:5*time.Second}
	tr:=&http.Transport{TLSHandshakeTimeout:5*time.Second,ResponseHeaderTimeout:15*time.Second,DisableKeepAlives:true}
	tr.DialContext=func(ctx context.Context,network,address string)(net.Conn,error){
		h,p,e:=net.SplitHostPort(address); if e!=nil || !strings.EqualFold(h,host){return nil,errors.New("ARTIFACT_HOST_MISMATCH")}
		ips,e:=net.DefaultResolver.LookupIPAddr(ctx,h); if e!=nil{return nil,e}
		for _,ip:=range ips { if !publicIP(ip.IP)||!ip.IP.IsGlobalUnicast(){return nil,errors.New("ARTIFACT_HOST_RESOLVES_TO_NON_PUBLIC_ADDRESS")} }
		if len(ips)==0{return nil,errors.New("ARTIFACT_DNS_EMPTY")}
		return dialer.DialContext(ctx,network,net.JoinHostPort(ips[0].IP.String(),p))
	}
	return &http.Client{Transport:tr,Timeout:30*time.Second,CheckRedirect:func(*http.Request,[]*http.Request)error{return http.ErrUseLastResponse}}
}
func (s *Server) download(ctx context.Context, raw, expected string, dest string) error {
	u,e:=url.Parse(raw); if e!=nil || u.Scheme!="https" || u.User!=nil || u.Port()!="" || !s.hosts[strings.ToLower(u.Hostname())]{return errors.New("ARTIFACT_URL_REJECTED")}
	req,e:=http.NewRequestWithContext(ctx,"GET",u.String(),nil); if e!=nil{return e}
	resp,e:=safeHTTPClient(u.Hostname()).Do(req); if e!=nil{return e}; defer resp.Body.Close()
	if resp.StatusCode!=200{return fmt.Errorf("ARTIFACT_HTTP_%d",resp.StatusCode)}
	f,e:=os.OpenFile(dest,os.O_CREATE|os.O_EXCL|os.O_WRONLY,0600); if e!=nil{return e}
	h:=sha256.New(); n,e:=io.Copy(io.MultiWriter(f,h),io.LimitReader(resp.Body,s.maxBundle+1)); ce:=f.Close(); if e!=nil{return e}; if ce!=nil{return ce}
	if n>s.maxBundle || hex.EncodeToString(h.Sum(nil))!=expected{return errors.New("ARTIFACT_DIGEST_OR_SIZE_MISMATCH")}; return nil
}
func extractTarGz(src,dest string,max int64) error {
	f,e:=os.Open(src); if e!=nil{return e}; defer f.Close(); gz,e:=gzip.NewReader(f); if e!=nil{return e}; defer gz.Close()
	tr:=tar.NewReader(gz); var total int64; entries:=0
	for { h,e:=tr.Next(); if e==io.EOF{break}; if e!=nil{return e}; entries++; if entries>100000||len(h.Name)>4096{return errors.New("ARCHIVE_ENTRY_LIMIT_EXCEEDED")}
		name:=filepath.Clean(filepath.FromSlash(h.Name)); if name=="." || filepath.IsAbs(name) || name==".." || strings.HasPrefix(name,".."+string(os.PathSeparator)){return errors.New("ARCHIVE_PATH_REJECTED")}
		target:=filepath.Join(dest,name); rel,e:=filepath.Rel(dest,target); if e!=nil || rel==".." || strings.HasPrefix(rel,".."+string(os.PathSeparator)){return errors.New("ARCHIVE_PATH_REJECTED")}
		switch h.Typeflag {
		case tar.TypeDir: if e=os.MkdirAll(target,0700); e!=nil{return e}
		case tar.TypeReg,tar.TypeRegA:
			total+=h.Size; if h.Size<0 || total>max{return errors.New("ARCHIVE_EXPANDED_SIZE_EXCEEDED")}
			if e=os.MkdirAll(filepath.Dir(target),0700); e!=nil{return e}; mode:=os.FileMode(h.Mode)&0777; if mode==0{mode=0600}; out,e:=os.OpenFile(target,os.O_CREATE|os.O_EXCL|os.O_WRONLY,mode); if e!=nil{return e}
			_,e=io.CopyN(out,tr,h.Size); ce:=out.Close(); if e!=nil{return e}; if ce!=nil{return ce}
		default: return errors.New("ARCHIVE_LINK_OR_SPECIAL_FILE_REJECTED")
		}
	}
	return nil
}
func copyTree(src,dst string) error {
	return filepath.Walk(src,func(p string,info os.FileInfo,e error)error{ if e!=nil{return e}; rel,e:=filepath.Rel(src,p); if e!=nil{return e}; if rel=="."{if e=os.MkdirAll(dst,0700);e!=nil{return e};return os.Chown(dst,65532,65532)}
		to:=filepath.Join(dst,rel); if info.Mode()&os.ModeSymlink!=0 { link,e:=os.Readlink(p); if e!=nil{return e}; if filepath.IsAbs(link){return errors.New("ROOTFS_ABSOLUTE_SYMLINK_REJECTED")}; resolved:=filepath.Clean(filepath.Join(filepath.Dir(rel),link)); if resolved==".."||strings.HasPrefix(resolved,".."+string(os.PathSeparator)){return errors.New("ROOTFS_SYMLINK_ESCAPE_REJECTED")}; if e=os.Symlink(link,to);e!=nil{return e};return os.Lchown(to,65532,65532) }; if !info.Mode().IsDir()&&!info.Mode().IsRegular(){return errors.New("ROOTFS_SPECIAL_FILE_REJECTED")}; if info.IsDir(){if e=os.MkdirAll(to,0700);e!=nil{return e};return os.Chown(to,65532,65532)}
		in,e:=os.Open(p); if e!=nil{return e}; defer in.Close(); out,e:=os.OpenFile(to,os.O_CREATE|os.O_EXCL|os.O_WRONLY,info.Mode().Perm()&0555|0400); if e!=nil{return e}; _,e=io.Copy(out,in); ce:=out.Close(); if e!=nil{return e}; if ce!=nil{return ce}; return os.Chown(to,65532,65532)
	})
}
func treeHash(root string)(string,error){
  h:=sha256.New()
  err:=filepath.Walk(root,func(p string,info os.FileInfo,e error)error{
    if e!=nil{return e}; rel,e:=filepath.Rel(root,p);if e!=nil{return e}; rel=filepath.ToSlash(rel)
    if info.Mode()&os.ModeSymlink!=0 { target,e:=os.Readlink(p);if e!=nil{return e};_,_=fmt.Fprintf(h,"L\\x00%s\\x00%s\\n",rel,target);return nil }
    if info.IsDir(){_,_=fmt.Fprintf(h,"D\\x00%s\\x00%o\\n",rel,info.Mode().Perm());return nil}
    if !info.Mode().IsRegular(){return errors.New("ROOTFS_SPECIAL_FILE_REJECTED")}
    _,_=fmt.Fprintf(h,"F\\x00%s\\x00%o\\n",rel,info.Mode().Perm())
    file,e:=os.Open(p);if e!=nil{return e};defer file.Close();_,e=io.Copy(h,file);if e!=nil{return e};_,_=h.Write([]byte{0});return nil
  })
  if err!=nil{return "",err};return hex.EncodeToString(h.Sum(nil)),nil
}
func sealRootfs(root string) error {
  return filepath.Walk(root,func(p string,info os.FileInfo,e error)error{if e!=nil{return e}; if info.IsDir(){return os.Chmod(p,0555)}; if info.Mode().IsRegular(){return os.Chmod(p,info.Mode().Perm()&0555|0400)}; return nil})
}
func (s *Server) validate(r Request) error {
	if !uuidRE.MatchString(r.TenantID)||!uuidRE.MatchString(r.ApprovalID)||!uuidRE.MatchString(r.ExecutionID)||r.WorkerID==""||len(r.WorkerID)>128{return errors.New("IDENTITY_INVALID")}
	if !revRE.MatchString(r.SourceRevision)||!shaRE.MatchString(r.SourceBundleSHA256)||r.ImageDigest!=s.image||!shaRE.MatchString(strings.TrimPrefix(r.ImageDigest,"sha256:")){return errors.New("PINNED_INPUT_INVALID")}
	if r.Operation!="test"&&r.Operation!="build"&&r.Operation!="lint"{return errors.New("OPERATION_NOT_ALLOWED")}
	l:=r.Limits; if l.CPUMillis<100||l.CPUMillis>2000||l.MemoryMiB<128||l.MemoryMiB>1536||l.PIDs<16||l.PIDs>512||l.TimeoutSeconds<1||l.TimeoutSeconds>900||l.DiskMiB<128||l.DiskMiB>1024{return errors.New("LIMITS_INVALID")}
	if r.ResourceID==""||len(r.ResourceID)>256{return errors.New("RESOURCE_INVALID")}; i:=r.Isolation; if i.Profile!="agenthub-untrusted-v1"||i.NetworkEgress||i.ReadOnlyRootFilesystem||i.HostMounts||i.Privileged||!i.AllCapabilitiesDropped{return errors.New("ISOLATION_PROFILE_MISMATCH")}
	return nil
}
func cleanupStaleJobs(state string) error {
  entries,e:=os.ReadDir(state);if e!=nil{return e}
  for _,entry:=range entries {
    name:=entry.Name(); path:=filepath.Join(state,name)
    if entry.IsDir()&&strings.HasPrefix(name,"job-") {
      _=syscall.Unmount(filepath.Join(path,"rootfs"),syscall.MNT_DETACH)
      if e=os.RemoveAll(path);e!=nil{return e}
    } else if strings.HasSuffix(name,".tmp") {
      if e=os.Remove(path);e!=nil&&!os.IsNotExist(e){return e}
    }
  }
  return nil
}
func (s *Server) persist(id string, rec Record) error {
	b,e:=json.Marshal(rec); if e!=nil{return e}; tmp:=filepath.Join(s.state,id+".tmp"); dst:=filepath.Join(s.state,id+".json")
	f,e:=os.OpenFile(tmp,os.O_CREATE|os.O_TRUNC|os.O_WRONLY,0600); if e!=nil{return e}; if _,e=f.Write(b); e!=nil{f.Close();return e}; if e=f.Sync(); e!=nil{f.Close();return e}; if e=f.Close(); e!=nil{return e}; if e=os.Rename(tmp,dst);e!=nil{return e}; dir,e:=os.Open(s.state);if e!=nil{return e};defer dir.Close();return dir.Sync()
}
func newIsolatedRunCommand(ctx context.Context, runsc, bundle, executionID string) *exec.Cmd {
  // Explicitly disable all external networking, including DNS, in the guest.
  return exec.CommandContext(ctx, runsc, "--network=none", "run", "--bundle", bundle, executionID)
}
func (s *Server) run(ctx context.Context,r Request)(Response,error) {
	job,err:=os.MkdirTemp(s.state,"job-"); if err!=nil{return Response{},err}; defer os.RemoveAll(job)
	root:=filepath.Join(job,"rootfs"); if err=os.Mkdir(root,0700); err!=nil{return Response{},err}; if err=syscall.Mount("tmpfs",root,"tmpfs",syscall.MS_NODEV|syscall.MS_NOSUID,fmt.Sprintf("size=%dm,mode=0700",r.Limits.DiskMiB)); err!=nil{return Response{},errors.New("PRIVATE_JOB_TMPFS_REQUIRED")}; defer syscall.Unmount(root,syscall.MNT_DETACH); if err=copyTree(s.rootfs,root); err!=nil{return Response{},err}; if err=sealRootfs(root); err!=nil{return Response{},err}
	bundle:=filepath.Join(job,"source.tgz"); if err=s.download(ctx,r.SourceBundleURL,r.SourceBundleSHA256,bundle); err!=nil{return Response{},err}
	workspace:=filepath.Join(root,"workspace"); if err=os.RemoveAll(workspace); err!=nil{return Response{},err}; if err=os.Mkdir(workspace,0700); err!=nil{return Response{},err}; if err=extractTarGz(bundle,workspace,int64(r.Limits.DiskMiB)*1024*1024); err!=nil{return Response{},err}; if err=filepath.Walk(workspace,func(p string,info os.FileInfo,e error)error{if e!=nil{return e}; mode:=os.FileMode(info.Mode().Perm()&0777);if info.IsDir(){mode=0700};if e=os.Chmod(p,mode);e!=nil{return e};return os.Chown(p,65532,65532)});err!=nil{return Response{},err}
	entry:=map[string]string{"test":"/opt/agenthub/entrypoints/test","build":"/opt/agenthub/entrypoints/build","lint":"/opt/agenthub/entrypoints/lint"}[r.Operation]
	if st,e:=os.Stat(filepath.Join(root,strings.TrimPrefix(entry,"/"))); e!=nil||!st.Mode().IsRegular()||st.Mode()&0111==0{return Response{},errors.New("TRUSTED_ENTRYPOINT_MISSING")}
	marker:=filepath.Join(root,".agenthub-image-digest"); if e:=os.WriteFile(marker,[]byte(s.image),0400); e!=nil{return Response{},e}; if e:=os.Chown(marker,65532,65532);e!=nil{return Response{},e}
	// The copied rootfs is disposable. Repository content is data placed beneath /workspace;
	// the fixed executable is outside that tree and cannot be overwritten by the archive.
	spec:=map[string]any{
		"ociVersion":"1.0.2","root":map[string]any{"path":"rootfs","readonly":false},
		"process":map[string]any{"terminal":false,"user":map[string]any{"uid":65532,"gid":65532,"additionalGids":[]int{}},"args":[]string{entry},"env":[]string{"PATH=/usr/bin:/bin","HOME=/tmp","LANG=C.UTF-8"},"cwd":"/workspace","rlimits":[]any{map[string]any{"type":"RLIMIT_FSIZE","hard":uint64(r.Limits.DiskMiB)*1024*1024,"soft":uint64(r.Limits.DiskMiB)*1024*1024},map[string]any{"type":"RLIMIT_NOFILE","hard":1024,"soft":1024},map[string]any{"type":"RLIMIT_CORE","hard":0,"soft":0}},"noNewPrivileges":true,"capabilities":map[string]any{"bounding":[]string{},"effective":[]string{},"inheritable":[]string{},"permitted":[]string{},"ambient":[]string{}}},
		"hostname":"agenthub-job","mounts":[]any{map[string]any{"destination":"/proc","type":"proc","source":"proc","options":[]string{"nosuid","noexec","nodev"}},map[string]any{"destination":"/dev","type":"tmpfs","source":"tmpfs","options":[]string{"nosuid","strictatime","mode=755","size=16m"}},map[string]any{"destination":"/tmp","type":"tmpfs","source":"tmpfs","options":[]string{"nosuid","nodev","mode=1777","size=32m"}}},
		"linux":map[string]any{"devices":[]any{map[string]any{"path":"/dev/null","type":"c","major":1,"minor":3,"fileMode":0666,"uid":65532,"gid":65532},map[string]any{"path":"/dev/zero","type":"c","major":1,"minor":5,"fileMode":0666,"uid":65532,"gid":65532},map[string]any{"path":"/dev/random","type":"c","major":1,"minor":8,"fileMode":0666,"uid":65532,"gid":65532},map[string]any{"path":"/dev/urandom","type":"c","major":1,"minor":9,"fileMode":0666,"uid":65532,"gid":65532}},"uidMappings":[]any{map[string]any{"containerID":65532,"hostID":65532,"size":1}},"gidMappings":[]any{map[string]any{"containerID":65532,"hostID":65532,"size":1}},"namespaces":[]any{map[string]any{"type":"pid"},map[string]any{"type":"network"},map[string]any{"type":"ipc"},map[string]any{"type":"uts"},map[string]any{"type":"mount"},map[string]any{"type":"user"}},"resources":map[string]any{"memory":map[string]any{"limit":int64(r.Limits.MemoryMiB)*1024*1024},"cpu":map[string]any{"quota":int64(r.Limits.CPUMillis)*100,"period":100000},"pids":map[string]any{"limit":r.Limits.PIDs}},"seccomp":map[string]any{"defaultAction":"SCMP_ACT_ERRNO","architectures":[]string{"SCMP_ARCH_X86_64","SCMP_ARCH_AARCH64"},"syscalls":[]any{map[string]any{"names":[]string{"read","write","openat","close","fstat","newfstatat","lseek","mmap","mprotect","munmap","brk","rt_sigaction","rt_sigprocmask","rt_sigreturn","ioctl","pread64","access","pipe","select","sched_yield","mremap","msync","mincore","madvise","dup","dup2","nanosleep","getpid","socket","connect","getsockname","getpeername","sendto","recvfrom","shutdown","bind","listen","getsockopt","setsockopt","clone","fork","vfork","execve","exit","wait4","kill","uname","fcntl","flock","fsync","fdatasync","getcwd","chdir","rename","mkdir","rmdir","unlink","readlink","chmod","fchmod","chown","fchown","umask","gettimeofday","getuid","getgid","geteuid","getegid","getppid","getpgrp","gettid","sysinfo","arch_prctl","set_tid_address","clock_gettime","clock_nanosleep","exit_group","epoll_wait","epoll_ctl","tgkill","openat2","statx","prlimit64","getrandom","memfd_create","futex","set_robust_list","rseq","close_range","clone3"},"action":"SCMP_ACT_ALLOW"}}}},
	}
	config,e:=json.Marshal(spec); if e!=nil{return Response{},e}; if e=os.WriteFile(filepath.Join(job,"config.json"),config,0600); e!=nil{return Response{},e}
	start:=time.Now().UTC(); timeout,cancel:=context.WithTimeout(ctx,time.Duration(r.Limits.TimeoutSeconds)*time.Second); defer cancel()
	cmd:=newIsolatedRunCommand(timeout,s.runsc,job,r.ExecutionID)
	defer func(){ _=exec.Command(s.runsc,"delete","--force",r.ExecutionID).Run() }()
	cmd.SysProcAttr=&syscall.SysProcAttr{Setpgid:true}
	stdout,stderr:=&cappedBuffer{max:256*1024},&cappedBuffer{max:256*1024}
	cmd.Stdout=stdout; cmd.Stderr=stderr
	err=cmd.Run(); if timeout.Err()!=nil { _=exec.Command(s.runsc,"kill",r.ExecutionID,"KILL").Run(); if cmd.Process!=nil{_=syscall.Kill(-cmd.Process.Pid,syscall.SIGKILL)}; _=exec.Command(s.runsc,"delete","--force",r.ExecutionID).Run(); return Response{},errors.New("EXECUTION_TIMEOUT") }
	exit:=0; if err!=nil { var ee *exec.ExitError; if errors.As(err,&ee){exit=ee.ExitCode()}else{return Response{},errors.New("RUNSC_EXECUTION_FAILED")} }
	outHash:=sha256.Sum256([]byte(stdout.b.String())); errHash:=sha256.Sum256([]byte(stderr.b.String()))
	a:=Attestation{ApprovalID:r.ApprovalID,ResourceID:r.ResourceID,ExecutionDigest:r.ExecutionDigest,WorkerID:r.WorkerID,ExecutionID:r.ExecutionID,TenantID:r.TenantID,SourceRevision:r.SourceRevision,SourceBundleSHA256:r.SourceBundleSHA256,ImageDigest:r.ImageDigest,Operation:r.Operation,StartedAt:start.Format(time.RFC3339Nano),FinishedAt:time.Now().UTC().Format(time.RFC3339Nano),ExitCode:exit,StdoutSHA256:hex.EncodeToString(outHash[:]),StderrSHA256:hex.EncodeToString(errHash[:]),SandboxProfile:"agenthub-untrusted-v1",NetworkEgress:false,ReadOnlyRootFilesystem:false,HostMounts:false,Privileged:false,AllCapabilitiesDropped:true}
	return Response{Attestation:a,Signature:s.sign(a)},nil
}
func (s *Server) handler(w http.ResponseWriter,r *http.Request) {
  if r.Method=="GET" && strings.HasPrefix(r.URL.Path,"/v1/executions/") {
    auth:=strings.TrimPrefix(r.Header.Get("Authorization"),"Bearer "); if len(auth)!=len(s.token)||subtle.ConstantTimeCompare([]byte(auth),[]byte(s.token))!=1{http.Error(w,"unauthorized",401);return}
    id:=strings.TrimPrefix(r.URL.Path,"/v1/executions/"); tenant:=r.URL.Query().Get("tenantId")
    if !uuidRE.MatchString(id)||!uuidRE.MatchString(tenant){http.Error(w,"not found",404);return}
    s.mu.Lock(); rec,ok:=s.records[id]; s.mu.Unlock()
    if !ok||rec.TenantID!=tenant{http.Error(w,"not found",404);return}
    w.Header().Set("Content-Type","application/json")
    _=json.NewEncoder(w).Encode(map[string]any{"executionId":id,"tenantId":rec.TenantID,"digest":rec.Digest,"state":rec.State,"response":rec.Response,"updatedAt":rec.UpdatedAt})
    return
  }
  if r.Method!="POST"||r.URL.Path!="/v1/executions"{http.NotFound(w,r);return}
	auth:=strings.TrimPrefix(r.Header.Get("Authorization"),"Bearer "); if len(auth)!=len(s.token)||subtle.ConstantTimeCompare([]byte(auth),[]byte(s.token))!=1{http.Error(w,"unauthorized",401);return}
	r.Body=http.MaxBytesReader(w,r.Body,64*1024); defer r.Body.Close(); var req Request; dec:=json.NewDecoder(r.Body); dec.DisallowUnknownFields(); if e:=dec.Decode(&req); e!=nil{http.Error(w,"invalid request",400);return}; var trailing any; if e:=dec.Decode(&trailing);e!=io.EOF{http.Error(w,"trailing request data",400);return}
	if e:=s.validate(req); e!=nil{http.Error(w,e.Error(),400);return}
	if r.Header.Get("Idempotency-Key")!=req.ExecutionID{http.Error(w,"idempotency key mismatch",400);return}
	select { case s.slots<-struct{}{}: defer func(){<-s.slots}(); default: http.Error(w,"runner capacity reached",429); return }
	dg:=requestDigest(req); if req.ExecutionDigest==""||req.ExecutionDigest!=dg{http.Error(w,"execution digest mismatch",409);return}
	s.mu.Lock(); if old,ok:=s.records[req.ExecutionID]; ok { s.mu.Unlock(); if old.Digest!=dg{http.Error(w,"idempotency conflict",409);return}; if old.State=="completed"&&old.Response!=nil{w.Header().Set("Content-Type","application/json"); _=json.NewEncoder(w).Encode(old.Response);return}; http.Error(w,"execution outcome unknown; reconciliation required",409);return }
	rec:=Record{TenantID:req.TenantID,Digest:dg,State:"running",UpdatedAt:time.Now().UTC().Format(time.RFC3339Nano)}; if e:=s.persist(req.ExecutionID,rec); e!=nil{s.mu.Unlock();http.Error(w,"state persistence failed",500);return}; s.records[req.ExecutionID]=rec; s.mu.Unlock()
	resp,e:=s.run(r.Context(),req)
	s.mu.Lock(); defer s.mu.Unlock()
	if e!=nil{rec.State="unknown";rec.UpdatedAt=time.Now().UTC().Format(time.RFC3339Nano); _=s.persist(req.ExecutionID,rec); s.records[req.ExecutionID]=rec;http.Error(w,"execution failed; outcome recorded unknown",502);return}
	rec.State="completed";rec.Response=&resp;rec.UpdatedAt=time.Now().UTC().Format(time.RFC3339Nano); if e=s.persist(req.ExecutionID,rec);e!=nil{http.Error(w,"result persistence failed; outcome unknown",500);return};s.records[req.ExecutionID]=rec
	w.Header().Set("Content-Type","application/json"); _=json.NewEncoder(w).Encode(resp)
}
func main() {
	get:=func(k,d string)string{if v:=os.Getenv(k);v!=""{return v};return d}
	if len(os.Args)==3&&os.Args[1]=="hash-rootfs"{v,e:=treeHash(os.Args[2]);if e!=nil{panic(e)};fmt.Println(v);return}
	s:=&Server{token:get("RUNNER_BEARER_TOKEN",""),key:get("RUNNER_ATTESTATION_KEY",""),image:get("RUNNER_IMAGE_DIGEST",""),rootfs:get("RUNNER_ROOTFS",""),rootfsHash:get("RUNNER_ROOTFS_TREE_SHA256",""),state:get("RUNNER_STATE_DIR","/var/lib/agenthub-runner"),runsc:get("RUNSC_PATH","/usr/bin/runsc"),hosts:map[string]bool{},maxBundle:64*1024*1024,records:map[string]Record{},slots:make(chan struct{},1)}
	if n,e:=strconv.ParseInt(os.Getenv("RUNNER_MAX_BUNDLE_BYTES"),10,64);e==nil&&n>0&&n<=256*1024*1024{s.maxBundle=n}
	for _,h:=range strings.Split(os.Getenv("RUNNER_ARTIFACT_HOSTS"),","){h=strings.ToLower(strings.TrimSpace(h));if h!=""{s.hosts[h]=true}}
	if len(s.token)<32||len(s.key)<32||s.token==s.key||!shaRE.MatchString(strings.TrimPrefix(s.image,"sha256:"))||!strings.HasPrefix(s.image,"sha256:")||s.rootfs==""||!shaRE.MatchString(s.rootfsHash)||len(s.hosts)==0{panic("RUNNER_REQUIRED_CONFIGURATION_INVALID")}
	if os.Geteuid()!=0{panic("RUNNER_REQUIRES_DEDICATED_ROOTFUL_HOST")}
	if st,e:=os.Stat(filepath.Join(s.rootfs,".agenthub-image-digest"));e!=nil||!st.Mode().IsRegular(){panic("RUNNER_ROOTFS_DIGEST_MARKER_MISSING")}
	marker,_:=os.ReadFile(filepath.Join(s.rootfs,".agenthub-image-digest"));if strings.TrimSpace(string(marker))!=s.image{panic("RUNNER_ROOTFS_DIGEST_MISMATCH")}; tree,e:=treeHash(s.rootfs);if e!=nil||tree!=s.rootfsHash{panic("RUNNER_ROOTFS_TREE_HASH_MISMATCH")}
	if st,e:=os.Stat(s.runsc);e!=nil||st.Mode()&0111==0{panic("GVisor_RUNSC_REQUIRED")}; if _,e:=os.Stat("/sys/fs/cgroup/cgroup.controllers");e!=nil{panic("CGROUP_V2_REQUIRED")}; if out,e:=exec.Command(s.runsc,"--version").CombinedOutput();e!=nil{panic("GVisor_RUNSC_VERSION_CHECK_FAILED: "+string(out))}
	if e:=os.MkdirAll(s.state,0700);e!=nil{panic(e)}; _=os.Chmod(s.state,0700); if e:=cleanupStaleJobs(s.state);e!=nil{panic("RUNNER_STALE_JOB_CLEANUP_FAILED: "+e.Error())}
	entries,_:=os.ReadDir(s.state);for _,entry:=range entries{if !strings.HasSuffix(entry.Name(),".json"){continue};data,e:=os.ReadFile(filepath.Join(s.state,entry.Name()));if e!=nil{panic(e)};var rec Record;if e=json.Unmarshal(data,&rec);e!=nil{panic("RUNNER_STATE_CORRUPT")};if rec.State=="running"{rec.State="unknown";rec.UpdatedAt=time.Now().UTC().Format(time.RFC3339Nano);id:=strings.TrimSuffix(entry.Name(),".json");if e=s.persist(id,rec);e!=nil{panic(e)}};s.records[strings.TrimSuffix(entry.Name(),".json")]=rec}
	mux:=http.NewServeMux();mux.HandleFunc("/v1/executions",s.handler);mux.HandleFunc("/v1/executions/",s.handler)
	addr:=get("RUNNER_LISTEN_ADDR","127.0.0.1:8443"); bindHost,_,bindErr:=net.SplitHostPort(addr); if bindErr!=nil{panic("RUNNER_LISTEN_ADDR_INVALID")}; bindIP:=net.ParseIP(bindHost); if bindHost!="localhost"&&(bindIP==nil||!bindIP.IsLoopback()){panic("RUNNER_MUST_BIND_LOOPBACK_BEHIND_PRIVATE_TLS_PROXY")}
	server:=&http.Server{Addr:addr,Handler:mux,ReadHeaderTimeout:5*time.Second,ReadTimeout:15*time.Second,WriteTimeout:950*time.Second,IdleTimeout:30*time.Second,MaxHeaderBytes:16*1024}
	signalChannel:=make(chan os.Signal,1); signal.Notify(signalChannel,syscall.SIGINT,syscall.SIGTERM); go func(){<-signalChannel; shutdown,cancel:=context.WithTimeout(context.Background(),20*time.Second);defer cancel();if e:=server.Shutdown(shutdown);e!=nil{_=server.Close()}}()
	if e:=server.ListenAndServe();e!=nil&&e!=http.ErrServerClosed{panic(e)}
}
