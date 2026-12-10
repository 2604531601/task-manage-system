const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const local = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}T${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
const today = () => local(new Date()).slice(0,10)+'T00:00';
const periodOf = start => `${start.slice(0,4)}-H${Number(start.slice(5,7)) <= 6 ? 1 : 2}`;
const format = value => value.replace('T',' ').replace(' 00:00','');
let data = {tasks:[],config:{tags:[],statuses:[]}}, current = periodOf(today()), editing = null, after = null, confirmed = null, view = 'tasks', pending = false;
let statsKind = 'week', statsAnchor = today().slice(0,10);
async function api(payload) {
  const response = await fetch('/api/tasks', payload ? {method:'POST',headers:{'Content-Type':'application/json','X-Task-App':'1'},body:JSON.stringify({...payload,revision:data.revision})} : {});
  const result = await response.json();
  if (!response.ok) throw Error(result.error || '请求失败，请重试');
  return result;
}
function toast(text) { $('toast').textContent=text; $('toast').hidden=false; clearTimeout(toast.timer); toast.timer=setTimeout(()=>$('toast').hidden=true,4500); }
async function load() { try { data=await api(); render(); } catch(error) { toast(error.message); } }
function options(values, selected, placeholder) { return `<option value="">${placeholder}</option>`+values.map(t=>`<option ${t===selected?'selected':''} value="${esc(t)}">${esc(t)}</option>`).join(''); }
function render() {
  const year = Number(current.slice(0,4)), half=current.endsWith('1')?1:2;
  const periods = new Set([current,...data.tasks.map(t=>periodOf(t.start))]);
  for(let y=year-2;y<=year+2;y++) for(let h=1;h<=2;h++) periods.add(`${y}-H${h}`);
  $('period').innerHTML=[...periods].sort().map(p=>`<option value="${p}" ${p===current?'selected':''}>${p.slice(0,4)} 年${p.endsWith('1')?'上':'下'}半年</option>`).join('');
  $('range').textContent=half===1?'01.01 — 06.30':'07.01 — 12.31';
  const tasks=data.tasks.filter(t=>periodOf(t.start)===current);
  const summary=TaskReports.summarize(data.tasks,statsKind,statsAnchor);
  const metricTasks=view==='stats'?summary.tasks:tasks, done=metricTasks.filter(t=>t.status==='已完成').length, effort=metricTasks.reduce((n,t)=>n+t.effort,0);
  $('metrics').innerHTML=[['任务总数',metricTasks.length,'项',view==='stats'?'所选统计周期的任务':'这半年的所有任务','▦'],['已完成',done,'项','每一步进展都值得记录','✓'],['累计工作量',Number(effort.toFixed(2)),'人天','按任务计划工作量累计','◷'],['完成率',metricTasks.length?Math.round(done/metricTasks.length*100):0,'%','持续推进，有条不紊','↗']].map(([title,value,unit,note,icon])=>`<div class="metric"><span class="caption">${title}</span><span class="metric-icon">${icon}</span><div class="value">${value}<small>${unit}</small></div><div class="detail">${note}</div></div>`).join('');
  const tag=$('tagFilter').value,status=$('statusFilter').value;
  $('tagFilter').innerHTML=options(data.config.tags,tag,'全部标签'); $('statusFilter').innerHTML=options(data.config.statuses,status,'全部状态');
  const search=$('search').value.toLowerCase();
  const visible=tasks.filter(t=>(!tag||t.tags.includes(tag))&&(!status||t.status===status)&&(!search||(t.description+' '+t.notes).toLowerCase().includes(search))).sort((a,b)=>a.start.localeCompare(b.start)||a.order-b.order);
  let html='',day='';
  visible.forEach(t=>{
    if(t.start.slice(0,10)!==day){day=t.start.slice(0,10);const count=visible.filter(v=>v.start.startsWith(day)).length;html+=`<div class="group-heading">${day}<span>${count} 项任务</span></div>`;}
    html+=`<article class="task-row"><div class="task-mark ${t.status==='已完成'?'done':''}">${t.status==='已完成'?'✓':''}</div><div class="task-body"><button class="task-title" data-edit="${t.id}">${esc(t.description)}</button><div class="task-meta">${t.tags.map(tag=>`<span class="chip ${tag.toUpperCase()==='BUG'?'bug':''}">${esc(tag)}</span>`).join('')}<span class="date-info">${format(t.start)} → ${format(t.end)} · ${t.effort} 人天</span></div>${t.notes?`<p class="notes">${esc(t.notes)}</p>`:''}</div><span class="status ${t.status==='已完成'?'done':t.status==='进行中'?'progress':''}">${esc(t.status)}</span><button class="row-edit" data-edit="${t.id}">编辑</button></article><div class="insert"><button data-after="${t.id}">＋ 插入任务</button></div>`;
  });
  $('taskView').innerHTML=html||`<div class="empty"><div class="empty-icon">▤</div><p>${tasks.length?'没有符合筛选条件的任务':'这个半年，留给新的计划'}</p><button class="secondary" data-new>＋ 记录第一项任务</button></div>`;
  const counts=summary.tags;
  $('statsView').innerHTML=renderReport(summary,statsKind,statsAnchor,esc);
  setView(view);
}
function setView(next) {view=next; document.querySelector('.period-bar').hidden=view==='stats';document.querySelector('.toolbar').hidden=view==='stats';$('taskView').hidden=view!=='tasks';$('statsView').hidden=view!=='stats';['tabTasks','navTasks'].forEach(id=>$(id).classList.toggle(id.startsWith('tab')?'selected':'active',view==='tasks'));['tabStats','navStats'].forEach(id=>$(id).classList.toggle(id.startsWith('tab')?'selected':'active',view==='stats'));}
function openEditor(id=null, anchor=null){
  editing=id;after=anchor;confirmed=null; const t=data.tasks.find(t=>t.id===id);
  $('taskForm').reset();$('editorTitle').textContent=t?'编辑任务':'新增任务';
  for(const key of ['description','status','effort','start','notes']) $(key).value=t?t[key]:({status:'未开始',effort:1,start:today()}[key]??'');
  $('tags').value=t?t.tags.join(', '):'';$('statuses').innerHTML=data.config.statuses.map(s=>`<option value="${esc(s)}">`).join('');$('tagsList').innerHTML=data.config.tags.map(s=>`<option value="${esc(s)}">`).join('');
  $('deleteTask').hidden=!t;$('deleteTask').textContent='删除任务';$('preview').hidden=true;$('formError').textContent='';$('saveTask').textContent='预览并保存'; updateEnd();$('editor').showModal();
}
function updateEnd(){const d=new Date($('start').value+'Z');if(!isNaN(d)){d.setTime(d.getTime()+Number($('effort').value)*86400000);$('end').value=isNaN(d)?'':d.toISOString().slice(0,16).replace('T',' ');}}
function payload(action){return {action,id:editing,after,cascade:$('cascade').checked,task:{description:$('description').value,status:$('status').value,effort:Number($('effort').value),start:$('start').value,notes:$('notes').value,tags:$('tags').value.split(/[,，]/).map(t=>t.trim()).filter(Boolean)}};}
async function submit(action){
  if(pending)return;pending=true;$('saveTask').disabled=true;$('deleteTask').disabled=true;
  try { const body=payload(action);const signature=JSON.stringify(body);
    if(confirmed!==signature){const preview=await api({...body,preview:true});$('preview').hidden=false;$('preview').innerHTML=`<strong>${action==='delete'?'确认删除这项任务？':'排期变更预览'}</strong><p>${preview.changes.length} 项已有任务的开始日期将调整（含其他半年任务）。</p>`+preview.changes.map(c=>`<p>${esc(c.description)}<br>${format(c.before)} → ${format(c.after)}</p>`).join('')+'<p>请确认日期；再次点击按钮写入 Excel。</p>';confirmed=signature;$('saveTask').textContent=action==='delete'?'返回保存任务':'确认保存';if(action==='delete')$('deleteTask').textContent='确认删除';return;}
    data=await api(body);$('editor').close();render();toast(action==='delete'?'任务已删除，排期已更新':'已保存到 Excel');
  }catch(error){$('formError').textContent=error.message;confirmed=null;}finally{pending=false;$('saveTask').disabled=false;$('deleteTask').disabled=false;}
}
$('newTask').onclick=()=>openEditor();$('closeEditor').onclick=()=>$('editor').close();$('refresh').onclick=load;
$('taskForm').onsubmit=e=>{e.preventDefault();submit(editing?'update':'create');};
$('taskForm').oninput=()=>{confirmed=null;$('preview').hidden=true;$('saveTask').textContent='预览并保存';$('deleteTask').textContent='删除任务';updateEnd();};
$('deleteTask').onclick=()=>submit('delete');
$('taskView').onclick=e=>{const edit=e.target.closest('[data-edit]'),insert=e.target.closest('[data-after]');if(edit)openEditor(edit.dataset.edit);else if(insert)openEditor(null,insert.dataset.after);else if(e.target.closest('[data-new]'))openEditor();};
for(const id of ['search','tagFilter','statusFilter']) $(id).addEventListener(id==='search'?'input':'change',render);
$('period').onchange=()=>{current=$('period').value;render();};
function shiftPeriod(n){let y=Number(current.slice(0,4)),h=Number(current.slice(-1))+n;if(h===0){h=2;y--;}if(h===3){h=1;y++;}current=`${y}-H${h}`;render();}
$('prevPeriod').onclick=()=>shiftPeriod(-1);$('nextPeriod').onclick=()=>shiftPeriod(1);
for(const id of ['navTasks','tabTasks']) $(id).onclick=()=>{view='tasks';render();};for(const id of ['navStats','tabStats']) $(id).onclick=()=>{view='stats';render();};
$('statsView').onchange=e=>{if(e.target.id==='statsAnchor' && e.target.value){statsAnchor=e.target.value;render();}};
$('statsView').onclick=async e=>{
  const button=e.target.closest('button');if(!button)return;
  if(button.dataset.kind){statsKind=button.dataset.kind;render();}
  else if(button.dataset.shift){statsAnchor=TaskReports.shift(statsKind,statsAnchor,Number(button.dataset.shift));render();}
  else if(button.hasAttribute('data-current')){statsAnchor=today().slice(0,10);render();}
  else if(button.hasAttribute('data-refresh')){load();}
  else if(button.hasAttribute('data-copy')){
    try{await navigator.clipboard.writeText($('reportText').value);toast('报告已复制');}
    catch(error){$('reportText').focus();$('reportText').select();toast('已选中报告，请按 Ctrl+C 或 Command+C 复制');}
  } else if(button.hasAttribute('data-download')){
    const r=TaskReports.range(statsKind,statsAnchor),url=URL.createObjectURL(new Blob([$ ('reportText').value],{type:'text/markdown;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download=`${r.title}-${r.start}.md`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
};
load();
