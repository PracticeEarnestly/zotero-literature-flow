import test from "node:test";
import {createHash} from "node:crypto";
const digest=(bytes:Uint8Array)=>createHash("sha256").update(bytes).digest("hex");
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const source = ["AttachmentGuard", "AnnotationMerge", "RepairAnnotations", "PdfVerifier", "PdfRepair"].map(name =>
  readFileSync(new URL("../src/core/" + name + ".ts", import.meta.url), "utf8")
    .replace(/^import .*$/gm, "").replace(/^export /gm, "")).join("\n");
const compiled = ts.transpileModule(source + "\nglobalThis.repair=PdfRepair;", {
  compilerOptions: {target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.None}
}).outputText;

function setup(opts: any = {}) {
  const enc = new TextEncoder(), path = "/library/main.pdf";
  const prefix = opts.tiny ? "%PDF-1.6" : "%PDF-1.6\n" + "article-prefix".repeat(100);
  const old = enc.encode(prefix), good = enc.encode(prefix + "\nstartxref\n123\n%%EOF\n");
  const files = new Map<string, Uint8Array>([[path, old.slice()]]);
  const events: string[] = [];
  let allowed = true;
  const note:any={id:11,key:"ANN",libraryID:1,parentID:10,isEditable:()=>true,isAnnotation:()=>true,
    annotationType:"highlight",annotationText:"text",annotationComment:"保留",annotationPosition:JSON.stringify({pageIndex:0,rects:[[1,2,3,4]]}),
    toJSON(){return {...this};}};
  const attachment: any = {
    id:10, libraryID:1, key:"PDFKEY", parentItemID:1, deleted:false,
    isImportedAttachment:()=>!opts.linked, isPDFAttachment:()=>true,
    getField:()=>opts.url ?? "https://publisher.example/article.pdf",
    getFilePathAsync:async()=>opts.moved ? "/other" : path,
    getAnnotations:()=>opts.annotations?[note]:[], getNotes:()=>opts.notes?[1]:[],
    getNote:()=>opts.note || ""
  };
  const parent = {id:1, key:"PAPER", libraryID:1, deleted:false,
    getField:(name:string)=>name==="DOI" ? "10.1234/example" : "Paper title"};
  const io = {
    exists:async(p:string)=>files.has(p),
    stat:async(p:string)=>({size:files.get(p)!.length}),
    read:async(p:string)=>files.get(p)!.slice(),
    makeDirectory:async()=>{},
    write:async(p:string,b:Uint8Array,o:any)=>{
      if(p.startsWith("/backup/")){
        assert.equal(o.mode,"create");
        events.push("backup");
        if(opts.reparent)attachment.parentItemID=9;
        if(opts.backupError)b=new Uint8Array([1]);
      }else{
        events.push("replace");
        assert.ok(o.tmpPath);
      }
      files.set(p,b.slice());
    },
    remove:async(p:string)=>{for(const k of files.keys())if(k.startsWith(p+"/"))files.delete(k);}
  };
  const context:any = {
    TextDecoder, TextEncoder, Uint8Array, setTimeout, clearTimeout, IOUtils:io, PathUtils:{join:(a:string,b:string)=>a+"/"+b},
    Services:{io:{newURI:(s:string)=>{const u=new URL(s);return {scheme:u.protocol.slice(0,-1),host:u.hostname,userPass:u.username||u.password};}}},
    Zotero:{
      Libraries:{get:()=>({editable:true,filesEditable:!opts.readOnly})},
      HTTP:opts.hang?{download:async(_url:string,p:string,o:any)=>new Promise((resolve,reject)=>{
        events.push("started");
        files.set(p,old.slice());
        assert.equal(o.noRetryOnThrottle,true);
        o.cancellerReceiver(()=>{events.push("aborted");reject(Error("aborted"));});
        allowed=false;
      })}:undefined,
      Reader:{_readers:opts.open?[{itemID:10}]:[]}, Sync:{Runner:{syncInProgress:opts.sync}},
      Utilities:{randomString:()=>"unique"},
      Attachments:{
        createTemporaryStorageDirectory:async()=>({path:"/temp",clone:()=>({path:"/temp",append(s:string){this.path+="/"+s;}})}),
        downloadFile:async(_u:string,p:string)=>{
          events.push("download");
          if(opts.denied)throw {status:403};
          if(opts.downloadError)throw Error("offline?token=PRIVATE");
          files.set(p,opts.wrong?enc.encode("%PDF-1.6\ndifferent\n%%EOF"):good.slice());
          if(opts.cancel)allowed=false;
          if(opts.move)opts.moved=true;
          if(opts.edit)files.set(path,enc.encode("user edit"));
        }
      },
      PDFWorker:opts.noWorker?{}:{
        _enqueue:async(fn:any)=>fn(),
        _query:async(name:string,args:any)=>{
          if(name==="pdf.hasAnnotations")return {hasAnnotations:!!opts.embedded};
          events.push("validate");
          assert.equal(name,"pdf.getFulltext");assert.equal(args.maxPages,null);
          assert.deepEqual(new Uint8Array(args.buf),good);
          if(opts.badParser)throw Error("broken");
          if(opts.annotate)opts.annotations=true;
          return {text:(opts.wrongIdentity?"wrong":"DOI 10.1234/example")+" text".repeat(30)+"\fpage".repeat(20),
            extractedPages:opts.partial?10:21,totalPages:21};
        }
      },
      Fulltext:{indexPDF:async()=>events.push("index")}
    },

  };
  vm.runInNewContext(compiled,context);
  context.repair.digest=digest;
  let record:any;
  return {files,events,path,old,good,note,record:()=>record,
    migrate:async(confirmAnnotations:any)=>{
      files.set("/download.pdf",good.slice());
      return context.repair.attempt(parent,attachment,"/backup",()=>allowed,undefined,"/download.pdf",{
        expectedAnnotations:context.repair.annotationHash(attachment),confirmAnnotations,onBackup:async(r:any)=>{record=r;}
      });
    },
    restore:(record:any)=>context.repair.attempt(parent,attachment,"/backup",()=>allowed,undefined,undefined,{restore:record,onBackup:async()=>{}}),
    run:(localFile?:string)=>context.repair.attempt(parent,attachment,"/backup",()=>allowed,
    async()=>events.push("reserve"),localFile)};
}

test("validate temporary bytes and verify backup before a single atomic replacement",async()=>{
  const f=setup(),r=await f.run();
  assert.equal(r.pages,21);assert.deepEqual(f.files.get(f.path),f.good);
  assert.deepEqual(f.files.get(r.backup),f.old);
  assert.deepEqual(f.events,["reserve","download","validate","backup","replace","index"]);
  assert(!f.files.has("/temp/recovery.pdf"));
});
test("blocked preflight never reserves a network attempt",async()=>{
  for(const options of [{linked:true},{annotations:true},{notes:true},{note:"note"},{open:true},{readOnly:true},
    {sync:true},{tiny:true},{url:"http://publisher.example"},{url:"https://user:pwd@publisher.example"},{noWorker:true}]){
    const f=setup(options);await assert.rejects(f.run(),/pdf-repair-/);
    assert.deepEqual(f.events,[]);assert.deepEqual(f.files.get(f.path),f.old);
  }
});
test("download and validation errors never touch the original, even briefly",async()=>{
  for(const options of [{wrong:true},{badParser:true},{partial:true},{wrongIdentity:true},{cancel:true},
    {annotate:true},{move:true},{downloadError:true}]){
    const f=setup(options);await assert.rejects(f.run(),/^(Error: )?(waiting|review)-pdf-repair-[a-z]+$/);
    assert(!f.events.includes("replace"));assert(!f.events.includes("backup"));
    assert.deepEqual(f.files.get(f.path),f.old);assert(!f.files.has("/temp/recovery.pdf"));
  }
});
test("late reparenting or bad backup blocks the write and external edits are preserved",async()=>{
  for(const options of [{backupError:true},{reparent:true},{edit:true}]){
    const f=setup(options);await assert.rejects(f.run());assert(!f.events.includes("replace"));
    assert.deepEqual(f.files.get(f.path),options.edit?new TextEncoder().encode("user edit"):f.old);
  }
});
test("access denial is actionable and local repair preserves both the external file and a backup",async()=>{
  const f=setup({denied:true});
  await assert.rejects(f.run(),/review-pdf-repair-access/);
  assert.deepEqual(f.files.get(f.path),f.old);
  f.files.set("/download.pdf",f.good.slice());
  const r=await f.run("/download.pdf");
  assert.deepEqual(f.events,["reserve","download","validate","backup","replace","index"]);
  assert.deepEqual(f.files.get(r.backup),f.old);assert.deepEqual(f.files.get("/download.pdf"),f.good);
});
test("manual file choice works without URL but does not bypass version or annotation checks",async()=>{
  for(const options of [{url:""},{url:"",annotations:true},{url:"",wrong:true}]){
    const f=setup(options);
    f.files.set("/download.pdf",options.wrong?new TextEncoder().encode("%PDF-1.6\nwrong%%EOF"):f.good);
    if(options.annotations||options.wrong){
      await assert.rejects(f.run("/download.pdf"));assert.deepEqual(f.files.get(f.path),f.old);
    }else assert.equal((await f.run("/download.pdf")).pages,21);
    assert(!f.events.includes("reserve"));assert(!f.events.includes("download"));
  }
});

test("restore refuses changed current file or changed backup without any write",async()=>{
  for (const changed of ["current","backup"]){
    const f=setup(),name="PDFKEY-abc.pdf";
    f.files.set(f.path,f.good.slice());f.files.set("/backup/"+name,f.old.slice());
    const target=changed==="current"?f.path:"/backup/"+name;
    f.files.get(target)![100]^=1;
    const before=f.files.get(f.path)!.slice();
    await assert.rejects(f.restore({file:name,oldHash:digest(f.old),newHash:digest(f.good)}),/concurrent/);
    assert.deepEqual(f.events,[]);assert.deepEqual(f.files.get(f.path),before);
  }
});

test("annotated repair is opt-in, checks quotes, and binds undo to unchanged annotations",async()=>{
  const f=setup({annotations:true});
  await assert.rejects(f.run(),/notes/);
  await assert.rejects(f.migrate(undefined),/notes/);
  await assert.rejects(f.migrate(()=>false),/declined/);
  await assert.rejects(f.migrate(()=>Promise.resolve(true)),/declined/);
  assert(!f.events.includes("backup"));assert.deepEqual(f.files.get(f.path),f.old);
  const result=await f.migrate((review:any)=>{
    assert.equal(review.count,1);assert.equal(review.quotes,1);assert.equal(review.pageNumbers.join(","),"1");
    assert.equal(review.source,"local");assert.equal(review.pages,21);return true;
  });
  assert.equal(result.annotationCount,1);assert.equal(f.note.parentID,10);assert.equal(f.note.annotationComment,"保留");
  assert.equal(f.record().annotationHash.length,64);assert(!JSON.stringify(f.record()).includes("保留"));
  f.note.annotationComment="edited";
  await assert.rejects(f.restore(f.record()),/annotations/);assert.deepEqual(f.files.get(f.path),f.good);
  f.note.annotationComment="保留";await f.restore(f.record());assert.deepEqual(f.files.get(f.path),f.old);
});
test("untrusted annotations, embedded content, page mismatch and concurrent edits fail closed",async()=>{
  for(const change of [{annotationIsExternal:true},{deleted:true},{parentID:4},{libraryID:3},{isEditable:()=>false},
    {annotationPosition:"bad"},{annotationPosition:JSON.stringify({pageIndex:21,rects:[[1,2,3,4]]})},
    {annotationPosition:JSON.stringify({pageIndex:20,rects:[[1,2,3,4]],nextPageRects:[[1,2,3,4]]})},
    {annotationText:"quote not on page"},{annotationPosition:JSON.stringify({pageIndex:1,rects:[[1,2,3,4]]})}]){
    const f=setup({annotations:true});Object.assign(f.note,change);
    await assert.rejects(f.migrate(()=>true),/notes|position/);
    assert(!f.events.includes("backup"));assert.deepEqual(f.files.get(f.path),f.old);
  }
  const embedded=setup({annotations:true,embedded:true});
  await assert.rejects(embedded.migrate(()=>true),/embedded/);
  const f=setup({annotations:true});
  await assert.rejects(f.migrate(()=>{f.note.annotationComment="edit";return true;}),/annotations/);
  assert(!f.events.includes("backup"));assert.deepEqual(f.files.get(f.path),f.old);
});

test("stopping an active transfer aborts the request and cleans up without touching the article",async()=>{
  const f=setup({hang:true});
  await assert.rejects(f.run(),/waiting-pdf-repair-changed/);
  assert.deepEqual(f.events,["reserve","started","aborted"]);
  assert.deepEqual([...f.files.keys()],[f.path]);
  assert.deepEqual(f.files.get(f.path),f.old);
});
