import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function verifier(data: Uint8Array, opts: { missing?: boolean; size?: number; readError?: boolean; pages?: number; risk?: (text:string)=>string } = {}) {
  const source = readFileSync(new URL("../src/core/PdfVerifier.ts", import.meta.url), "utf8")
    .replace(/^import .*$/gm, "").replace(/^export /gm, "");
  const context: any = {
    TextDecoder, lfSourceRisk:opts.risk,
    Zotero:{PDFWorker:{_enqueue:(f:any)=>f(),_query:async()=>({extractedPages:opts.pages??2,totalPages:2})}},
    IOUtils: {
      exists: async () => !opts.missing,
      stat: async () => ({ size: opts.size ?? data.length }),
      read: async () => { if (opts.readError) throw Error("I/O"); return data; }
    }
  };
  vm.runInNewContext(ts.transpileModule(source + "\nglobalThis.v=PdfVerifier;", {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText, context);
  return context.v;
}
const bytes = (s: string) => new TextEncoder().encode(s);

test("local PDF integrity recognises EOF and the observed truncated PDF", async () => {
  assert.equal(await verifier(bytes("%PDF-1.7\ncontent\n%%EOF\n")).localIntegrity("x"), "valid-marker");
  assert.equal(await verifier(bytes("%PDF-1.6\ntruncated content")).localIntegrity("x"), "damaged");
  assert.equal(await verifier(bytes("<html>not a pdf</html>\n%%EOF")).localIntegrity("x"), "damaged");
});

test("unreadable and large PDFs are unknown, never called damaged", async () => {
  assert.equal(await verifier(bytes("x"), { missing: true }).localIntegrity("x"), "unknown");
  assert.equal(await verifier(bytes("x"), { size: 70 * 1024 * 1024 }).localIntegrity("x"), "unknown");
  assert.equal(await verifier(bytes("x"), { readError: true }).localIntegrity("x"), "unknown");
});

test("repair requires a complete DOI outside references or strong title evidence if there is no DOI", () => {
  const v = verifier(bytes("x"));
  const title = "Peripheral cytokine signatures predict pulmonary fibrosis progression";
  const doi = "10.1234/abc";
  assert(v.matchesRepair("https://doi.org/10.1234/ABC.", doi, title));
  for (const text of [title, title+"\nReferences\n"+doi, "110.1234/abc", doi+".1", doi+"d", doi+"-supp"]) {
    assert(!v.matchesRepair(text, doi, title), text);
  }
  assert(v.matchesRepair(title, "", title));
  assert(!v.matchesRepair("cytokine", "", "cytokine"));
});

test("new download requires both PDF markers and all pages to parse",async()=>{
  const prefix="%PDF-1.6\n"+"abc".repeat(4000);
  await assert.rejects(verifier(bytes(prefix)).verifyStructure("x"),/结束标记/);
  await assert.rejects(verifier(bytes(prefix+"%%EOF"),{pages:1}).verifyStructure("x"),/全部 PDF 页面/);
  await verifier(bytes(prefix+"%%EOF")).verifyStructure("x");
});

test("an excluded source cannot satisfy download verification or damaged-file replacement by DOI",()=>{
  const v=verifier(bytes("x"),{risk:t=>t.includes("withdrawn")?"withdrawn":""});
  const doi="10.1234/paper",text=doi+" withdrawn";
  assert.equal(v.verifyText(text,{doi}).status,"review");
  assert.equal(v.matchesRepair(text,doi,"Paper title"),false);
});
