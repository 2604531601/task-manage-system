const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const local = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}T${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
const today = () => local(new Date()).slice(0,10)+'T00:00';
const periodOf = start => `${start.slice(0,4)}-H${Number(start.slice(5,7)) <= 6 ? 1 : 2}`;
const format = value => value.replace('T',' ').replace(' 00:00','');
let data = {tasks:[],config:{tags:[],statuses:[]}}, current = periodOf(today()), editing = null, after = null, confirmed = null, view = 'tasks', pending = false;
let taskMode = 'day', taskDate = today().slice(0,10);
let dailyTag = null;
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
  $('taskDate').value=taskDate;
  $('dailyMode').setAttribute('aria-pressed',taskMode==='day');
  $('halfMode').setAttribute('aria-pressed',taskMode==='half');
  document.querySelectorAll('[data-day]').forEach(b=>b.setAttribute('aria-pressed',taskMode==='day' && taskDate===offsetDay(today().slice(0,10),Number(b.dataset.day))));
  const tasks=taskMode==='day'?TaskReports.tasksForDay(data.tasks,taskDate):data.tasks.filter(t=>periodOf(t.start)===current);
  const summary=TaskReports.summarize(data.tasks,statsKind,statsAnchor);
  const metricTasks=view==='stats'?summary.tasks:tasks, done=metricTasks.filter(t=>t.status==='已完成').length, effort=metricTasks.reduce((n,t)=>n+t.effort,0);
  $('metrics').innerHTML=[['任务总数',metricTasks.length,'项',view==='stats'?'所选统计周期的任务':(taskMode==='day'?'日期范围覆盖当天的任务':'这半年的所有任务'),'▦'],['已完成',done,'项','每一步进展都值得记录','✓'],['累计工作量',Number(effort.toFixed(2)),'人天','按任务计划工作量累计','◷'],['完成率',metricTasks.length?Math.round(done/metricTasks.length*100):0,'%','持续推进，有条不紊','↗']].map(([title,value,unit,note,icon])=>`<div class="metric"><span class="caption">${title}</span><span class="metric-icon">${icon}</span><div class="value">${value}<small>${unit}</small></div><div class="detail">${note}</div></div>`).join('');
  const tag=$('tagFilter').value,status=$('statusFilter').value;
  $('tagFilter').innerHTML=options(data.config.tags,tag,'全部标签'); $('statusFilter').innerHTML=options(data.config.statuses,status,'全部状态');
  const search=$('search').value.toLowerCase();
  const categories=TaskReports.tagSummary(tasks);
  $('dailyTags').hidden=view!=='tasks'||taskMode!=='day';
  $('dailyTags').innerHTML=`<div class="daily-tags-heading"><h2>${taskDate} · 问题分类</h2><button class="secondary" data-all-categories>查看全部 ${tasks.length} 项</button></div><p class="hint">统计当天全部任务，不受下方搜索和筛选影响。多标签任务分别计数，未添加标签的任务归入“未分类”。</p>`+(categories.length?`<div class="daily-tag-grid">${categories.map((c,i)=>`<button class="daily-tag-card" data-category="${i}" aria-pressed="${dailyTag===c.tag}"><strong>${esc(c.tag)}</strong><span class="category-total">${c.total}<small>项</small></span><span>已完成 ${c.done} · 未完成 ${c.total-c.done}</span></button>`).join('')}</div>`:'<p class="hint">当天暂无任务分类。</p>');
  $('dailyTags').onclick=e=>{
    const category=e.target.closest('[data-category]');
    if(category){dailyTag=categories[Number(category.dataset.category)].tag;for(const id of ['search','tagFilter','statusFilter'])$(id).value='';render();}
    else if(e.target.closest('[data-all-categories]')){dailyTag=null;for(const id of ['search','tagFilter','statusFilter'])$(id).value='';render();}
  };
  const visible=tasks.filter(t=>(taskMode!=='day'||dailyTag===null||(t.tags.length?t.tags:['未分类']).includes(dailyTag))&&(!tag||t.tags.includes(tag))&&(!status||t.status===status)&&(!search||(t.description+' '+t.notes).toLowerCase().includes(search))).sort((a,b)=>a.start.localeCompare(b.start)||a.order-b.order);
  let html='',day='';
  visible.forEach(t=>{
    const groupDay=taskMode==='day'?taskDate:t.start.slice(0,10);
    if(groupDay!==day){day=groupDay;const count=taskMode==='day'?visible.length:visible.filter(v=>v.start.startsWith(day)).length;html+=`<div class="group-heading">${day}<span>${count} 项任务</span></div>`;}
    html+=`<article class="task-row"><input type="checkbox" class="task-complete" data-complete="${esc(t.id)}" ${t.status==='已完成'?'checked':''} aria-label="${esc(t.description)}：标记为已完成"><div class="task-body"><button class="task-title" data-edit="${t.id}">${esc(t.description)}</button><div class="task-meta">${t.tags.map(tag=>`<span class="chip ${tag.toUpperCase()==='BUG'?'bug':''}">${esc(tag)}</span>`).join('')}<span class="date-info">${format(t.start)} → ${format(t.end)} · ${t.effort} 人天</span></div>${t.notes?`<p class="notes">${esc(t.notes)}</p>`:''}</div><span class="status ${t.status==='已完成'?'done':t.status==='进行中'?'progress':''}">${esc(t.status)}</span><button type="button" class="postpone-task secondary" data-postpone="${esc(t.id)}" aria-label="${esc(t.description)}：延期一天">延期一天</button><button class="row-edit" data-edit="${t.id}">编辑</button></article><div class="insert"><button data-after="${t.id}">＋ 插入任务</button></div>`;
  });
  $('taskView').innerHTML=html||`<div class="empty"><div class="empty-icon">▤</div><p>${tasks.length?'没有符合筛选条件的任务':(taskMode==='day'?taskDate+' 暂无计划任务':'这个半年，留给新的计划')}</p><button class="secondary" data-new>＋ 记录第一项任务</button></div>`;
  const counts=summary.tags;
  $('statsView').innerHTML=renderReport(summary,statsKind,statsAnchor,esc);
  setView(view);
}
function setView(next) {view=next; document.querySelector('.period-bar').hidden=view==='stats'||taskMode==='day';$('dayBar').hidden=view==='stats';document.querySelector('.toolbar').hidden=view==='stats';$('taskView').hidden=view!=='tasks';$('statsView').hidden=view!=='stats';['tabTasks','navTasks'].forEach(id=>$(id).classList.toggle(id.startsWith('tab')?'selected':'active',view==='tasks'));['tabStats','navStats'].forEach(id=>$(id).classList.toggle(id.startsWith('tab')?'selected':'active',view==='stats'));}
function openEditor(id=null, anchor=null){
  editing=id;after=anchor;confirmed=null; const t=data.tasks.find(t=>t.id===id);
  $('taskForm').reset();$('editorTitle').textContent=t?'编辑任务':'新增任务';
  $('newTagPanel').hidden=true;$('tagError').textContent='';
  for(const key of ['description','status','effort','start','notes']) $(key).value=t?t[key]:({status:'未开始',effort:1,start:taskMode==='day'?taskDate+'T00:00':today()}[key]??'');
  $('tags').value=t?t.tags.join(', '):'';
  const statuses=[...new Set(['未开始',...data.config.statuses,...(t?[t.status]:[])])];
  $('status').innerHTML=statuses.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('')+'<option value="">＋ 新增状态…</option>';
  $('status').value=t?t.status:'未开始';$('customStatus').hidden=true;$('customStatus').required=false;$('customStatus').value='';
  $('tagChoices').innerHTML=data.config.tags.map(s=>`<button type="button" class="secondary" data-tag="${esc(s)}">＋ ${esc(s)}</button>`).join('');
  $('deleteTask').hidden=!t;$('deleteTask').textContent='删除任务';$('preview').hidden=true;$('formError').textContent='';$('saveTask').textContent='预览并保存'; updateEnd();$('editor').showModal();
}
function updateEnd(){const d=new Date($('start').value+'Z');if(!isNaN(d)){d.setTime(d.getTime()+Number($('effort').value)*86400000);$('end').value=isNaN(d)?'':d.toISOString().slice(0,16).replace('T',' ');}}
function payload(action){return {action,id:editing,after,cascade:$('cascade').checked,task:{description:$('description').value,status:$('status').value||$('customStatus').value.trim(),effort:Number($('effort').value),start:$('start').value,notes:$('notes').value,tags:$('tags').value.split(/[,，]/).map(t=>t.trim()).filter(Boolean)}};}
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
$('taskView').onchange=async e=>{
  const checkbox=e.target.closest('[data-complete]');if(!checkbox)return;
  const task=data.tasks.find(t=>t.id===checkbox.dataset.complete);if(!task)return;
  const wasDone=task.status==='已完成';
  if(pending){checkbox.checked=wasDone;return;}
  pending=true;checkbox.disabled=true;
  try{
    data=await api({action:'update',id:task.id,task:{status:checkbox.checked?'已完成':'未开始'},cascade:false});
    render();toast(checkbox.checked?'已标记为已完成':'已恢复为未开始');
  }catch(error){checkbox.checked=wasDone;toast(error.message);}
  finally{pending=false;checkbox.disabled=false;}
};
async function postponeTask(button){
  if(pending)return;
  const task=data.tasks.find(t=>t.id===button.dataset.postpone);if(!task)return;
  pending=true;button.disabled=true;
  try{
    const start=offsetDay(task.start.slice(0,10),1)+task.start.slice(10);
    data=await api({action:'update',id:task.id,task:{start},cascade:false});
    render();toast('任务已延期一天，开始和结束时间已顺延');
  }catch(error){toast(error.message);}
  finally{pending=false;button.disabled=false;}
}
$('taskView').onclick=e=>{const postpone=e.target.closest('[data-postpone]');if(postpone)return postponeTask(postpone);const edit=e.target.closest('[data-edit]'),insert=e.target.closest('[data-after]');if(edit)openEditor(edit.dataset.edit);else if(insert)openEditor(null,insert.dataset.after);else if(e.target.closest('[data-new]'))openEditor();};
for(const id of ['search','tagFilter','statusFilter']) $(id).addEventListener(id==='search'?'input':'change',()=>{if(id==='tagFilter')dailyTag=null;render();});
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

function offsetDay(date, n) {const d=new Date(date+'T12:00:00');d.setDate(d.getDate()+n);return local(d).slice(0,10);}
function selectDay(date) {if(!date)return;dailyTag=null;taskDate=date;taskMode='day';current=periodOf(date);render();}
$('taskDate').onchange=()=>selectDay($('taskDate').value);
$('prevDay').onclick=()=>selectDay(offsetDay(taskDate,-1));
$('nextDay').onclick=()=>selectDay(offsetDay(taskDate,1));
document.querySelectorAll('[data-day]').forEach(b=>b.onclick=()=>selectDay(offsetDay(today().slice(0,10),Number(b.dataset.day))));
$('dailyMode').onclick=()=>{taskMode='day';render();};
$('halfMode').onclick=()=>{taskMode='half';current=periodOf(taskDate);render();};
$('clearFilters').onclick=()=>{dailyTag=null;for(const id of ['search','tagFilter','statusFilter'])$(id).value='';render();};
$('status').onchange=()=>{const custom=!$('status').value;$('customStatus').hidden=!custom;$('customStatus').required=custom;if(custom)$('customStatus').focus();};
$('tagChoices').onclick=e=>{const b=e.target.closest('[data-tag]');if(!b)return;const tags=$('tags').value.split(/[,，]/).map(t=>t.trim()).filter(Boolean);if(!tags.includes(b.dataset.tag))tags.push(b.dataset.tag);$('tags').value=tags.join(', ');$('tags').dispatchEvent(new Event('input',{bubbles:true}));};
$('newTag').onclick=()=>{$('newTagPanel').hidden=false;$('newTagName').value='';$('tagError').textContent='';$('newTagName').focus();};
$('cancelTag').onclick=()=>{$('newTagPanel').hidden=true;};
function addNewTag(){
  const name=$('newTagName').value.trim();
  if(!name || /[,，]/.test(name)){$('tagError').textContent='请输入一个标签名称，不要包含逗号';$('newTagName').focus();return;}
  const tags=$('tags').value.split(/[,，]/).map(t=>t.trim()).filter(Boolean);
  if(tags.includes(name)){$('tagError').textContent='当前任务已添加该标签';return;}
  tags.push(name);$('tags').value=tags.join(', ');
  $('tags').dispatchEvent(new Event('input',{bubbles:true}));
  $('newTagPanel').hidden=true;toast('标签已添加，保存任务后生效');
}
$('addTag').onclick=addNewTag;
$('newTagName').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();addNewTag();}};
async function backupRequest(path='',method='GET') {
  const response=await fetch('/api/backups'+path,{method,headers:{'X-Task-App':'1'}});
  const result=await response.json();if(!response.ok)throw Error(result.error||'备份操作失败');return result;
}
async function renderBackups() {
  const result=await backupRequest();
  $('backupList').innerHTML=result.backups.map(b=>`<article class="backup-row"><div><strong>${b.manual?'手动备份':'自动备份'}</strong><p>${esc(b.name)} · ${(b.size/1024).toFixed(1)} KB</p></div><a class="button secondary" href="/api/backups/${encodeURIComponent(b.name)}">下载</a><button class="danger" data-delete-backup="${esc(b.name)}">删除</button></article>`).join('')||'<p class="hint">暂无备份，点击“一键备份”创建。</p>';
}
$('backupNow').onclick=async()=>{const b=$('backupNow');b.disabled=true;try{await backupRequest('','POST');toast('备份已保存');if($('backupsDialog').open)await renderBackups();}catch(e){toast(e.message);}finally{b.disabled=false;}};
$('manageBackups').onclick=async()=>{try{await renderBackups();$('backupsDialog').showModal();}catch(e){toast(e.message);}};
$('closeBackups').onclick=()=>$('backupsDialog').close();
$('backupList').onclick=async e=>{const b=e.target.closest('[data-delete-backup]');if(!b)return;if(!confirm('确定删除备份 '+b.dataset.deleteBackup+'？当前任务不会被删除。'))return;b.disabled=true;try{await backupRequest('/'+encodeURIComponent(b.dataset.deleteBackup),'DELETE');await renderBackups();toast('备份已删除');}catch(e){toast(e.message);}finally{b.disabled=false;}};
