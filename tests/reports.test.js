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
test('daily category totals count statuses, multiple tags and uncategorized tasks',()=>{
  const result=R.tagSummary([
    {tags:['BUG','现网问题'],status:'已完成',effort:1},
    {tags:['BUG'],status:'进行中',effort:.5},
    {tags:[],status:'未开始',effort:1},
    {tags:['测试'],status:'已暂停',effort:1}
  ]);
  assert.deepEqual(result.find(c=>c.tag==='BUG'),{tag:'BUG',total:2,done:1,effort:1.5});
  assert.equal(result.find(c=>c.tag==='现网问题').done,1);
  assert.equal(result.find(c=>c.tag==='未分类').total,1);
  assert.equal(result.find(c=>c.tag==='测试').done,0);
  assert.deepEqual(R.tagSummary([]),[]);
});
test('daily plans include overlapping dates and exclude midnight end boundaries',()=>{
  const spanning={...tasks[0],start:'2026-12-16T09:00',end:'2026-12-18T12:00'};
  for(const day of ['2026-12-16','2026-12-17','2026-12-18']){
    assert.deepEqual(R.tasksForDay([spanning],day),[spanning]);
    assert.equal(R.tagSummary(R.tasksForDay([spanning],day))[0].done,1);
  }
  for(const day of ['2026-12-15','2026-12-19'])assert.deepEqual(R.tasksForDay([spanning],day),[]);
  const midnight={...spanning,start:'2026-12-14T00:00',end:'2026-12-15T00:00'};
  assert.equal(R.tasksForDay([midnight],'2026-12-14').length,1);
  assert.equal(R.tasksForDay([midnight],'2026-12-15').length,0);
  assert.deepEqual(R.tagSummary(R.tasksForDay([midnight],'2026-12-15')),[]);
  assert.equal(R.tasksForDay([{...midnight,end:'2026-12-15T00:01'}],'2026-12-15').length,1);
  const midnightSeconds={...midnight,end:'2026-12-15T00:00:00'};
  assert.equal(R.tasksForDay([midnightSeconds],'2026-12-15').length,0);
  const year={...spanning,start:'2026-12-31T12:00',end:'2027-01-02T12:00'};
  assert.equal(R.tasksForDay([year],'2027-01-01').length,1);
  assert.equal(R.tasksForDay([{...year,end:'2027-01-01T00:00'}],'2027-01-01').length,0);
  const leap={...spanning,start:'2028-02-28T12:00',end:'2028-03-01T12:00'};
  assert.equal(R.tasksForDay([leap],'2028-02-29').length,1);
  const instant={...spanning,start:'2026-12-16T09:00',end:'2026-12-16T09:00'};
  assert.equal(R.tasksForDay([instant],'2026-12-16').length,1);
  assert.equal(R.tasksForDay([instant],'2026-12-17').length,0);
});
test('checkbox saves completion, refreshes counts, and rolls back failed saves',async()=>{
  const elements=new Map();
  const element=id=>{if(!elements.has(id))elements.set(id,{value:'',innerHTML:'',hidden:false,classList:{toggle(){}},setAttribute(){},addEventListener(){}});return elements.get(id);};
  let stored=[{...tasks[2],id:'daily-task'}],revision='initial',fail=false,lastPayload;
  const context=vm.createContext({console,Date,Map,Set,Number,String,JSON,TaskReports:R,
    setTimeout:()=>0,clearTimeout(){},
    document:{getElementById:element,querySelector:element,querySelectorAll:()=>[]},
    fetch:async(url,options)=>{
      if(options?.method==='POST'){
        lastPayload=JSON.parse(options.body);
        assert.equal(lastPayload.revision,revision);
        if(fail)return {ok:false,json:async()=>({error:'保存失败，请刷新重试'})};
        stored=stored.map(t=>({...t,status:lastPayload.task.status}));revision+='-saved';
      }
      return {ok:true,json:async()=>({tasks:stored,config:{tags:['BUG'],statuses:['未开始','已完成']},revision})};
    }});
  vm.runInContext(fs.readFileSync('static/reports-ui.js','utf8'),context);
  vm.runInContext(fs.readFileSync('static/app.js','utf8'),context);
  await new Promise(resolve=>setImmediate(resolve));
  element('taskDate').value='2026-12-14';element('taskDate').onchange();
  const checkbox={checked:true,disabled:false,dataset:{complete:'daily-task'},closest(){return this;}};
  await element('taskView').onchange({target:checkbox});
  assert.equal(lastPayload.cascade,false);
  assert.deepEqual(lastPayload.task,{status:'已完成'});
  assert.equal(stored[0].start,tasks[2].start);
  assert.equal(stored[0].end,tasks[2].end);
  assert.match(element('dailyTags').innerHTML,/已完成 1 · 未完成 0/);
  assert.match(element('taskView').innerHTML,/data-complete="daily-task" checked/);
  checkbox.checked=false;
  await element('taskView').onchange({target:checkbox});
  assert.equal(stored[0].status,'未开始');
  assert.match(element('dailyTags').innerHTML,/已完成 0 · 未完成 1/);
  fail=true;checkbox.checked=true;
  await element('taskView').onchange({target:checkbox});
  assert.equal(checkbox.checked,false);assert.equal(checkbox.disabled,false);
  assert.equal(stored[0].status,'未开始');
  assert.match(element('toast').textContent,/保存失败/);
});
test('postpone button shifts one task across the year, prevents double saves and handles failure',async()=>{
  const elements=new Map();
  const element=id=>{if(!elements.has(id))elements.set(id,{value:'',innerHTML:'',hidden:false,classList:{toggle(){}},setAttribute(){},addEventListener(){}});return elements.get(id);};
  const original={...tasks[0],id:'postpone-task',start:'2026-12-31T12:00',end:'2027-01-01T00:00',effort:.5};
  let stored=[original,{...tasks[2],id:'other'}],revision='initial',fail=false,lastPayload,saves=0,release;
  const context=vm.createContext({console,Date,Map,Set,Number,String,JSON,TaskReports:R,
    setTimeout:()=>0,clearTimeout(){},
    document:{getElementById:element,querySelector:element,querySelectorAll:()=>[]},
    fetch:async(url,options)=>{
      if(options?.method==='POST'){
        saves++;lastPayload=JSON.parse(options.body);
        assert.equal(lastPayload.revision,revision);
        await new Promise(resolve=>{release=resolve;});
        if(fail)return {ok:false,json:async()=>({error:'保存失败，请刷新重试'})};
        stored=stored.map(t=>t.id===lastPayload.id?{...t,start:lastPayload.task.start,
          end:new Date(Date.parse(lastPayload.task.start+'Z')+t.effort*86400000).toISOString().slice(0,16)}:t);
        revision+='-saved';
      }
      return {ok:true,json:async()=>({tasks:stored,config:{tags:['BUG'],statuses:['已完成','未开始']},revision})};
    }});
  vm.runInContext(fs.readFileSync('static/reports-ui.js','utf8'),context);
  vm.runInContext(fs.readFileSync('static/app.js','utf8'),context);
  await new Promise(resolve=>setImmediate(resolve));
  element('taskDate').value='2026-12-31';element('taskDate').onchange();
  assert.match(element('taskView').innerHTML,/data-postpone="postpone-task"/);
  const button={disabled:false,dataset:{postpone:'postpone-task'}};
  const event={target:{closest:selector=>selector==='[data-postpone]'?button:null}};
  const saving=element('taskView').onclick(event);
  assert.equal(button.disabled,true);
  await element('taskView').onclick(event);assert.equal(saves,1);
  release();await saving;
  assert.deepEqual(lastPayload.task,{start:'2027-01-01T12:00'});assert.equal(lastPayload.cascade,false);
  assert.equal(stored[0].end,'2027-01-02T00:00');
  assert.equal(stored[0].status,original.status);assert.equal(stored[0].effort,original.effort);
  assert.equal(stored[1].start,tasks[2].start);assert.equal(button.disabled,false);
  assert.match(element('taskView').innerHTML,/暂无计划任务/);
  element('nextDay').onclick();assert.match(element('taskView').innerHTML,/修复 BUG/);
  fail=true;const failed=element('taskView').onclick(event);release();await failed;
  assert.equal(stored[0].start,'2027-01-01T12:00');assert.equal(button.disabled,false);
  assert.match(element('toast').textContent,/保存失败/);
});
test('app renders task and report views and changes report periods without a runtime error',async()=>{
  const elements=new Map();
  const element=id=>{if(!elements.has(id))elements.set(id,{value:'',innerHTML:'',hidden:false,classList:{toggle(){}},setAttribute(){},addEventListener(){}});return elements.get(id);};
  const context=vm.createContext({console,Date,Map,Set,Number,String,JSON,TaskReports:R,
    document:{getElementById:element,querySelector:element,querySelectorAll:()=>[]},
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
  element('taskDate').value='2026-12-07';element('taskDate').onchange();
  assert.match(element('taskView').innerHTML,/修复 BUG/);
  assert.doesNotMatch(element('taskView').innerHTML,/下周任务/);
  assert.match(element('metrics').innerHTML,/日期范围覆盖当天的任务/);
  assert.match(element('dailyTags').innerHTML,/BUG/);
  assert.match(element('dailyTags').innerHTML,/已完成 1 · 未完成 0/);
  assert.equal(element('dailyTags').hidden,false);
  element('dailyTags').onclick({target:{closest:selector=>selector==='[data-category]'?{dataset:{category:'0'}}:null}});
  assert.match(element('taskView').innerHTML,/修复 BUG/);
  element('nextDay').onclick();assert.equal(element('taskDate').value,'2026-12-08');
  assert.doesNotMatch(element('taskView').innerHTML,/修复 BUG/);
  assert.match(element('taskView').innerHTML,/暂无计划任务/);
  assert.match(element('dailyTags').innerHTML,/当天暂无任务分类/);
  element('nextDay').onclick();assert.equal(element('taskDate').value,'2026-12-09');
  assert.match(element('taskView').innerHTML,/暂无计划任务/);
  assert.match(element('dailyTags').innerHTML,/当天暂无任务分类/);
  element('prevDay').onclick();
  element('prevDay').onclick();assert.equal(element('taskDate').value,'2026-12-07');
  element('halfMode').onclick();assert.match(element('taskView').innerHTML,/下周任务/);
  assert.equal(element('dailyTags').hidden,true);
  element('dailyMode').onclick();assert.doesNotMatch(element('taskView').innerHTML,/下周任务/);
  element('taskDate').value='2026-12-31';element('taskDate').onchange();
  element('nextDay').onclick();assert.equal(element('taskDate').value,'2027-01-01');
});
