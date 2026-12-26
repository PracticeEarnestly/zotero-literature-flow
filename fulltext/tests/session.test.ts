import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import ts from "typescript";
import {readFileSync} from "node:fs";

function setup(saved:string,web:string,handler:(path:string,token:string)=>any){
  const calls:string[]=[],writes:string[]=[];
  const context:any={
    JLSS_BASE_URL:"https://example.invalid",
    SecureStore:{get:async()=>saved,set:async(_:string,v:string)=>{writes.push(v);saved=v;}},
    Zotero:{HTTP:{request:async(_:string,url:string,o:any)=>{
      const path=new URL(url).pathname;
      calls.push(path+" "+o.headers.token);
      const result=handler(path,o.headers.token);
      return {status:result.status||200,responseText:JSON.stringify(result)};
    }}}
  };
  const source=["AuthManager","JLSSClient"].map(name=>readFileSync(new URL("../src/core/"+name+".ts",import.meta.url),"utf8")
    .replace(/^import .*$/gm,"").replace(/^export /gm,"")).join("\n");
  const code=ts.transpileModule(source+"\nglobalThis.client=JLSSClient;globalThis.auth=AuthManager;",{
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}
  }).outputText;
  vm.runInNewContext(code,context);
  context.auth.storageForOrigin=()=>({getItem:(k:string)=>k==="token"?web:""});
  return {client:context.client,auth:context.auth,writes,calls};
}
const good={code:200,data:{dataList:[]}};
test("a renewed web session is validated once before replacing expired API credentials",async()=>{
  const env=setup("old","new",(_,token)=>token==="old"?{code:501}:good);
  await Promise.all([env.client.testConnection(),env.client.testConnection()]);
  assert.deepEqual(env.writes,["new"]);
  assert(env.calls.every(c=>c.startsWith("/task/myHelpList")));
});
test("a probe will not promote a malformed candidate or erase stored credentials",async()=>{
  for(const failure of [{status:503},{code:200,data:{}},{code:501}]){
    const env=setup("saved","bad",()=>failure);
    await assert.rejects(env.client.verifyToken("bad",true));
    assert.deepEqual(env.writes,[]);
  }
});
test("repeated expired token is suppressed, not saved or resubmitted",async()=>{
  const env=setup("old","old",()=>({status:401}));
  for(let i=0;i<3;i++)await assert.rejects(env.client.testConnection(),{name:"JLSSAuthRequiredError"});
  assert.equal(env.calls.length,1);assert.deepEqual(env.writes,[]);
});
test("no credentials cause no outbound request and no task submission",async()=>{
  const env=setup("","",()=>good);
  await assert.rejects(env.client.submit({queryText:"test"}),{name:"JLSSAuthRequiredError"});
  assert.deepEqual(env.calls,[]);
});
test("transient errors never replay a submission or invalidate login",async()=>{
  const env=setup("saved","new",()=>({status:502}));
  await assert.rejects(env.client.submit({queryText:"test"}),/502/);
  assert.deepEqual(env.calls,["/search/trans saved"]);assert.deepEqual(env.writes,[]);
});

test("verification outage while recovering never sends a paper and retains the original login",async()=>{
  const env=setup("","candidate",()=>({status:503}));
  await assert.rejects(env.client.submit({queryText:"test"}),{name:"JLSSAuthRequiredError",transient:true});
  assert.deepEqual(env.calls,["/task/myHelpList candidate"]);
  assert.deepEqual(env.writes,[]);
});
test("rotation is checked before one bounded retry of a rejected write",async()=>{
  const env=setup("old","replacement",(_,token)=>token==="old"?{status:401}:good);
  await env.client.submit({queryText:"test"});
  assert.deepEqual(env.calls,["/search/trans old","/task/myHelpList replacement","/search/trans replacement"]);
  assert.deepEqual(env.writes,["replacement"]);
});
test("a refresh credential is never treated as an access credential",()=>{
  const env=setup("","",()=>good);
  const storage={length:1,key:()=>"refresh_token",getItem:(key:string)=>key==="refresh_token"?"unusable":null};
  assert.equal(env.auth.extractTokenFromStorage(storage),"");
});

test("Zotero 10 recovery supplies a live event window with JLSS principals",async()=>{
  const source=readFileSync(new URL("../src/core/AuthManager.ts",import.meta.url),"utf8").replace(/^import .*$/gm,"").replace(/^export /gm,"");
  const win={},context:any={
    Zotero:{getMainWindow:()=>win},
    Services:{io:{newURI:(u:string)=>u},scriptSecurityManager:{createContentPrincipal:(u:string)=>({url:u})}},
    Components:{interfaces:{},classes:{"@mozilla.org/dom/localStorage-manager;1":{getService:()=>({
      createStorage:(w:any,a:any,b:any,u:string)=>{
        if(w!==win || a!==b || a.url!==u || u!=="https://jlyl.jlss.vip/")throw Error("unexpected context");
        return {getItem:(name:string)=>name==="token"?"synthetic-credential":null};
      }
    })}}}
  };
  vm.runInNewContext(ts.transpileModule(source+"\nglobalThis.auth=AuthManager;",{
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}
  }).outputText,context);
  assert.equal(await context.auth.recoverTokenFromWebStorage(),"synthetic-credential");
});
