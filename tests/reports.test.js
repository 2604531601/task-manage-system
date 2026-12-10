const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const R = require('../static/reports.js');

test('weeks start on Monday, including Sunday and year boundaries',()=>{
  assert.deepEqual(R.range('week','2027-01-03'),{start:'2026-12-28',end:'2027-01-04',last:'2027-01-03',title:'周会'});
  assert.equal(R.range('week','2027-01-04').start,'2027-01-04');
});
test('calendar months, leap years, half years and years',()=>{
  assert.equal(R.range('month','2028-02-29').last,'2028-02-29');
  assert.equal(R.shift('month','2026-01-31',1),'2026-02-01');
  assert.equal(R.range('half','2026-06-30').end,'2026-07-01');
  assert.equal(R.range('half','2026-07-01').end,'2027-01-01');
  assert.equal(R.shift('half','2026-12-10',1),'2027-01-01');
  assert.equal(R.shift('week','2026-12-31',1),'2027-01-04');
  assert.equal(R.range('year','2026-12-31').end,'2027-01-01');
});
const tasks=[
  {description:'修复 BUG',start:'2026-12-07T00:00',end:'2026-12-08T00:00',effort:1,status:'已完成',tags:['BUG','现网问题'],notes:'恢复稳定',order:0},
  {description:'优化',start:'2026-12-13T12:00',end:'2026-12-14T00:00',effort:.5,status:'进行中',tags:[],notes:'',order:1},
  {description:'下周任务',start:'2026-12-14T00:00',end:'2026-12-15T00:00',effort:1,status:'未开始',tags:['BUG'],notes:'',order:2},
];
test('period membership, current status, fractional effort and multiple tags',()=>{
  const s=R.summarize(tasks,'week','2026-12-10');
  assert.equal(s.tasks.length,2);assert.equal(s.done.length,1);assert.equal(s.effort,1.5);
  assert.equal(s.tags.find(t=>t.tag==='BUG').done,1);
  assert.equal(s.tags.find(t=>t.tag==='未分类').total,1);
  const text=R.report(s,'week');assert.match(text,/修复 BUG/);assert.match(text,/恢复稳定/);assert.doesNotMatch(text,/下周任务/);
});
test('OKR draft uses recorded evidence and explicit placeholders; empty reports work',()=>{
  const text=R.report(R.summarize(tasks,'half','2026-12-10'),'half');
  assert.match(text,/KR 成果记录/);assert.match(text,/待补充/);
  const empty=R.summarize([],'year','2026-12-10');
  assert.match(R.report(empty,'year'),/完成率 0%/);
});
test('app renders task and report views and changes report periods without a runtime error',async()=>{
  const elements=new Map();
  const element=id=>{if(!elements.has(id))elements.set(id,{value:'',innerHTML:'',hidden:false,classList:{toggle(){}},addEventListener(){}});return elements.get(id);};
  const context=vm.createContext({console,Date,Map,Set,Number,String,JSON,TaskReports:R,
    document:{getElementById:element,querySelector:element},
    fetch:async()=>({ok:true,json:async()=>({tasks,config:{tags:['BUG'],statuses:['已完成']},revision:'test'})})});
  vm.runInContext(fs.readFileSync('static/reports-ui.js','utf8'),context);
  vm.runInContext(fs.readFileSync('static/app.js','utf8'),context);
  await new Promise(resolve=>setImmediate(resolve));
  element('navStats').onclick();
  assert.match(element('statsView').innerHTML,/报告草稿/);
  await element('statsView').onclick({target:{closest:()=>({dataset:{kind:'half'}})}});
  assert.match(element('statsView').innerHTML,/半年 OKR 回顾/);
  assert.match(element('statsView').innerHTML,/&gt;/);
  element('navTasks').onclick();assert.equal(element('taskView').hidden,false);
});
