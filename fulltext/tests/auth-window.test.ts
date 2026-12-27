import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";

const script=readFileSync(new URL("../addon/content/auth-window.js",import.meta.url),"utf8");
const origin="https://jlyl.jlss.vip";
const center="文献传递列表 定题检索记录 定题发票开具 学术质控记录";
const menu="个人中心 我的订单 帮助中心 退 出";

function setup(text:string,opts:any={}){
  const calls:string[]=[],status:any={style:{}};
  const doc={body:{innerText:text},querySelectorAll:(sel:string)=>sel==="input[type=password]"?
    (opts.password?[{}]:[]):opts.menu?[{textContent:opts.menu}]:[]};
  const page={document:doc,location:{href:origin+(opts.route||"/jss/"),origin},localStorage:{getItem:()=>"test-only"}};
  let callback:any;
  const browser={currentURI:{prePath:origin},contentWindow:opts.framed?null:page,
    messageManager:{addMessageListener:(_:string,fn:any)=>callback=fn,removeMessageListener:()=>{},
      loadFrameScript:(url:string)=>vm.runInNewContext(decodeURIComponent(url.slice(url.indexOf(",")+1)),{
        content:page,sendAsyncMessage:(_:string,data:any)=>callback({data})})}};
  const api={assistLogin:()=>opts.assist===true,get credentials(){calls.push("read credentials");return {};},verifyToken:async(_:string,save:boolean)=>{calls.push(save?"verify/save":"verify");if(opts.reject)throw Error("expired");},
    resume:async()=>calls.push("resume")};
  const env:any={window:{arguments:[{wrappedJSObject:api}],addEventListener:()=>{}},
    document:{getElementById:(id:string)=>id==="status"?status:browser},setTimeout:()=>0};
  vm.runInNewContext(script.replace("  function load() {","  globalThis.fill = tryAutofill; globalThis.check = probeLoginState; function load() {"),env);
  return {calls,check:env.check,fill:env.fill,status};
}
for(const framed of [false,true]){
  test("JLSS profile and spaced logout pass both probes, frame="+framed,async()=>{
    for(const [text,popup] of [[center,""],["首页",menu],[menu,""]]){
      const e=setup(text,{framed,menu:popup});
      assert.equal(await e.check(true),true);
      await e.check(true);
      assert.deepEqual(e.calls,["verify/save","resume"]);
    }
  });
  test("login route, password, unrelated exit or invalid API never resume, frame="+framed,async()=>{
    for(const [text,options] of [[center,{password:true}],[center,{route:"/jss/#/login"}],
        [center,{reject:true}],["退出",{}],["首页",{menu:"退出"}],["请先登录 "+center,{}]] as const){
      const e=setup(text,{framed,...options});
      assert.equal(await e.check(true),false);
      assert(!e.calls.includes("resume"));
      if(!("reject" in options))assert(!e.calls.includes("verify/save"));
    }
  });
}

test("disabled login assistance leaves automatic credential entry off",async()=>{
  const e=setup("请先登录");
  await e.fill();
  assert.deepEqual(e.calls,[]);
  await e.fill(true);
  assert.deepEqual(e.calls,["read credentials"]);
  const enabled=setup("请先登录",{assist:true});
  await enabled.fill();
  assert.deepEqual(enabled.calls,["read credentials"]);
});
