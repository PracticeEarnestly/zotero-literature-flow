import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const source=["AttachmentGuard","Metadata","QuotaRetry","PdfSources"].map(name=>
  readFileSync(new URL("../src/core/"+name+".ts",import.meta.url),"utf8")
    .replace(/^import .*$/gm,"").replace(/^export /gm,"")).join("\n");
const js=ts.transpileModule(source+"\nglobalThis.sources=PdfSources;",{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}
}).outputText;
function setup(opts:any={}){
  const requests:string[]=[],prefs=new Map(),doi="10.1111/test",item={id:1,key:"PAPER",libraryID:opts.group?2:1,
    getField:(key:string)=>key==="DOI"?doi:""};
  class Login extends Error {}
  let claim=0,valid=true;
  const ctx:any={
    setTimeout,clearTimeout,TASK_FAILED:new Set(["3","6"]),TASK_SUCCESS:"2",PREF_PREFIX:"prefix",
    getRetrievalStrategy:()=>opts.strategy||"zotero_then_jlss",
    QueueStore:{find:()=>opts.entry},JLSSAuthRequiredError:Login,
    Services:{io:{newURI:(url:string)=>{const u=new URL(url);return {host:u.host,userPass:u.username||u.password,scheme:u.protocol.slice(0,-1)};}}},
    Zotero:{Libraries:{userLibraryID:1},Prefs:{get:(k:string)=>prefs.get(k),set:(k:string,v:string)=>prefs.set(k,v)},
      Attachments:{downloadFile:async()=>requests.push("download"),
        getFileResolvers:(_:any,m:string[])=>m.map(method=>({url:opts.url||"https://example.org",method})),
        downloadFirstAvailableFile:async(m:any[],_:any,o:any)=>{
          assert.equal(o.shouldDisplayCaptcha,false);o.onBeforeRequest(opts.url||"https://example.org");
          requests.push(...m.map(r=>r.method));return {url:"https://example.org/file.pdf"};
        }}},
    JLSSClient:{
      listAllTasks:async()=>{requests.push("list");if(opts.login)throw new Login();return opts.records||[];},
      getDownloadURL:async()=>{requests.push("get");return opts.url||"https://publisher.example/file";},
      submit:async(md:any)=>{assert.equal(md.queryText,doi);assert(claim);requests.push("submit");
        if(opts.quota)throw Error("当日传递次数已达上限");
        if(opts.timeout)throw Error("timeout");}
    }
  };
  vm.runInNewContext(js,ctx);
  const guard=()=>{if(!valid)throw Error("waiting-pdf-repair-changed");};
  return {requests,prefs,claim:()=>claim,run:()=>ctx.sources.jlss(item,"/tmp/file",guard,{
    allowSubmit:()=>!!opts.enabled,submittedAt:claim||opts.submitted,
    reserveSubmission:async(at:number)=>{claim=at;if(opts.cancel)valid=false;}
  }),native:()=>ctx.sources.native(item,"/tmp/file",["oa"],guard)};
}
test("no new delivery without consent, for groups, Zotero only, or a cancelled task",async()=>{
  for(const opts of [{},{enabled:true,group:true},{enabled:true,strategy:"zotero_only"},{enabled:true,entry:{state:"cancelled"}}]){
    const f=setup(opts);assert.equal(await f.run(),false);assert.deepEqual(f.requests,[]);
  }
});
test("tracked JLSS result uses an existing UUID and no fresh submission",async()=>{
  const f=setup({entry:{source:"jlss",taskUUID:"abc",state:"done"},records:[{uuid:"abc",taskStatus:"2"}]});
  assert(await f.run());assert.deepEqual(f.requests,["list","get","download"]);
});
test("after durable claim, timeout or delayed remote visibility never resubmits",async()=>{
  for(const timeout of [true,false]){
    const opts:any={enabled:true,timeout};
    const f=setup(opts);await assert.rejects(f.run(),timeout?/network/:/delivery/);
    await assert.rejects(f.run(),/delivery/);
    opts.records=[{taskTitle:"10.1111/test",taskStatus:"2"}];
    assert(await f.run());
    assert.deepEqual(f.requests,["list","submit","list","list","get","download"]);
  }
});
test("quota, authentication and cancellation defer without a repeated submission",async()=>{
  const quota=setup({enabled:true,quota:true});
  await assert.rejects(quota.run(),/quota/);assert.equal(quota.claim(),0);
  await assert.rejects(quota.run(),/quota/);assert.equal(quota.requests.filter(r=>r==="submit").length,1);
  const login=setup({enabled:true,login:true});
  await assert.rejects(login.run(),/login/);assert.deepEqual(login.requests,["list"]);
  const cancel=setup({enabled:true,cancel:true});
  await assert.rejects(cancel.run(),/changed/);assert.deepEqual(cancel.requests,["list"]);
});
test("unsafe resolver URL is refused and OA uses temporary storage",async()=>{
  for(const url of ["http://example.org","https://a:b@example.org","invalid"]){
    const f=setup({url});await assert.rejects(f.native(),/repair-url/);assert.deepEqual(f.requests,[]);
  }
  const valid=setup();assert(await valid.native());assert.deepEqual(valid.requests,["oa"]);
});
