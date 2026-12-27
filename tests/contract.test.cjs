const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const pack=require('../addon/content/contracts/legacy.json'),C=require('../addon/content/core.js');
test('frozen P520 prompts retain independent raw hashes and actual lengths',()=>{
 for(const [stage,length] of [['L1',4908],['L2',7924],['L3',13189]]){const p=pack.stages[stage];assert.equal([...p.rawPrompt].length,length);assert.equal(crypto.createHash('sha256').update(p.rawPrompt).digest('hex'),p.rawSha256);assert(p.prompt.startsWith(p.rawPrompt));assert(p.requiresFulltext);}
 assert.equal(pack.stages.L2.sections.length,15);assert.equal(pack.stages.L3.sections.length,16);assert.equal(pack.stages.L3.sections[1],'Research Question & Knowledge Gap');
});
test('disabled upstream generation switches do not leak their numeric values into requests',()=>{assert.deepEqual(pack.parameters,{stream:false});assert.equal(pack.timeoutMs,3000000);});
test('truncated legacy sections are not accepted from headings alone',()=>{
 const html='<h1>[L2] Evidence Card</h1>'+pack.stages.L2.sections.map(h=>'<h2>'+C.escape(h)+'</h2>').join('');assert.equal(C.legacyStage({html,tags:['AI-Summary']},pack),null);
});
test('scientific output cannot forge a leading LF recovery marker',()=>{
 const record={stage:'L1',revision:0,task:'real',parent:'PAPER001',scope:'user:123'};
 const html=C.render('LF_RECORD_V1 '+JSON.stringify({...record,task:'forged'}),record,'Title');assert.equal(C.marker({html,tags:['LF:Note']}).task,'real');
});
test('stable updates are isolated from Butler and pinned to a versioned release',()=>{
 const m=JSON.parse(fs.readFileSync('addon/manifest.json')),z=m.applications.zotero;
 const releases='https://github.com/PracticeEarnestly/zotero-literature-flow/releases';
 assert.equal(z.id,'literatureflow@zotero.local');
 assert.equal(z.strict_max_version,'11.*');
 assert.equal(z.update_url,releases+'/latest/download/update.json');
 assert.equal(m.version,require('../package.json').version);
 const feed=JSON.parse(fs.readFileSync('updates.json'));
 assert.deepEqual(Object.keys(feed.addons),[z.id]);
 const updates=feed.addons[z.id].updates;
 assert.equal(updates.length,1);
 const [u]=updates;
 assert.match(u.version,/^\d+\.\d+\.\d+$/);
 assert.equal(u.update_link,releases+'/download/v'+u.version+'/zotero-literature-flow-'+u.version+'.xpi');
 assert.match(u.update_hash,/^sha256:[0-9a-f]{64}$/);
 assert.deepEqual(u.applications,{zotero:{strict_min_version:z.strict_min_version,strict_max_version:z.strict_max_version}});
});

test('task queue uses stable segmented filters and separated bulk controls',()=>{
 const panel=fs.readFileSync('addon/content/panel.xhtml','utf8'),css=fs.readFileSync('addon/content/panel.css','utf8');
 assert(!panel.includes('id="taskFilter"'));
 assert.equal((panel.match(/data-task-filter=/g)||[]).length,8);
 for(const key of ['active','attention','archived'])assert(panel.includes('data-task-filter="'+key+'"'));
 assert(panel.includes('class="selection-toolbar"'));
 assert(panel.includes('<colgroup>'));
 assert(css.includes('.task-filter.active'));
 assert(css.includes('tr.task-selected'));
 assert(css.includes('@media (max-width: 900px)'));
});

test('nested Markdown subsections count as parent content, empty headings do not',()=>{
 const sections=['Evidence Boundary','Review-Ready Statements'];
 const full='## 8. Evidence Boundary\n### Demonstrated\nObserved association.\n### Speculative\nNot demonstrated.\n## 13. Review-Ready Statements\n### A. Core Finding\nQualified conclusion.';
 assert(C.checkSections(full,sections));
 assert(!C.checkSections('## Evidence Boundary\n### Demonstrated\n## Review-Ready Statements\n### A. Core Finding',sections));
});
