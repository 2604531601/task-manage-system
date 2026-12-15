/* Calendar-only calculations use UTC to avoid timezone/DST boundary drift. */
(function (root) {
  const labels = {week:'周会', month:'月报', half:'半年 OKR 回顾', year:'年度总结'};
  const iso = d => d.toISOString().slice(0, 10);
  function range(kind, anchor) {
    if (!Object.hasOwn(labels, kind)) throw Error('未知统计周期');
    const d = new Date(anchor.slice(0,10)+'T00:00:00Z');
    if (isNaN(d)) throw Error('请选择有效日期');
    const year=d.getUTCFullYear(), month=d.getUTCMonth();
    let start, end;
    if (kind==='week') {
      start=new Date(d); start.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);
      end=new Date(start); end.setUTCDate(start.getUTCDate()+7);
    } else {
      const m=kind==='year'?0:kind==='half'?(month<6?0:6):month;
      start=new Date(Date.UTC(year,m,1));
      end=new Date(Date.UTC(year,m+(kind==='year'?12:kind==='half'?6:1),1));
    }
    const last=new Date(end); last.setUTCDate(last.getUTCDate()-1);
    return {start:iso(start),end:iso(end),last:iso(last),title:labels[kind]};
  }
  function shift(kind, anchor, direction) {
    const r=range(kind,anchor), d=new Date(r.start+'T00:00:00Z');
    if(kind==='week') d.setUTCDate(d.getUTCDate()+7*direction);
    else d.setUTCMonth(d.getUTCMonth()+(kind==='year'?12:kind==='half'?6:1)*direction);
    return iso(d);
  }
  function summarize(all, kind, anchor) {
    const period=range(kind,anchor);
    const tasks=all.filter(t=>t.start.slice(0,10)>=period.start && t.start.slice(0,10)<period.end).sort((a,b)=>a.start.localeCompare(b.start)||a.order-b.order);
    const done=tasks.filter(t=>t.status==='已完成');
    return {period,tasks,done,effort:tasks.reduce((n,t)=>n+t.effort,0),tags:tagSummary(tasks)};
  }
  function tagSummary(tasks) {
    const tags=new Map();
    for(const t of tasks) for(const tag of (t.tags.length?t.tags:['未分类'])) {
      const value=tags.get(tag)||{tag,total:0,done:0,effort:0};
      value.total++;value.done+=t.status==='已完成'?1:0;value.effort+=t.effort;tags.set(tag,value);
    }
    return [...tags.values()].sort((a,b)=>b.total-a.total||a.tag.localeCompare(b.tag));
  }
  function tasksForDay(tasks, day) {
    // Project local wall times onto UTC for calendar math, without DST drift.
    // Task intervals are [start, end); zero-duration tasks stay on their start day.
    const dayStart=Date.parse(day+'T00:00:00Z'), dayEnd=dayStart+86400000;
    return tasks.filter(t=>{
      const start=Date.parse(t.start+'Z'), end=Date.parse(t.end+'Z');
      return start===end?t.start.slice(0,10)===day:start<dayEnd && end>dayStart;
    });
  }
  function report(summary, kind) {
    const {period,tasks,done,tags,effort}=summary;
    const number=n=>Number(n.toFixed(2));
    const oneLine=value=>String(value||'').replace(/[\r\n]+/g,' ').trim();
    const lines=[`# ${period.title}（${period.start} ～ ${period.last}）`, '',
      '> 口径：按开始日期归属周期，展示任务当前状态；工作量为计划人天，不是实际投入。', '',
      '## 工作概览', `- 任务 ${tasks.length} 项，已完成 ${done.length} 项，完成率 ${tasks.length?Math.round(done.length/tasks.length*100):0}%。`,
      `- 计划工作量 ${number(effort)} 人天。`, '', '## 标签统计',
      ...tags.map(t=>`- ${oneLine(t.tag)}：${t.total} 项，已完成 ${t.done} 项，计划 ${number(t.effort)} 人天。`),
      ...(tags.length?[]:['- 暂无任务。']), ''];
    const section=(title,items)=>{
      lines.push(`## ${title}`);
      lines.push(...(items.length?items.map(t=>`- ${oneLine(t.description)}（${t.status}；${t.effort} 人天；${t.start.slice(0,10)} → ${t.end.slice(0,10)}）${t.notes?'；备注：'+oneLine(t.notes):''}`):['- 暂无。']));
      lines.push('');
    };
    section('已完成事项',done);
    section('进行中事项',tasks.filter(t=>t.status==='进行中'));
    section('待推进 / 其他状态',tasks.filter(t=>!['已完成','进行中'].includes(t.status)));
    if(kind==='half') {
      lines.push('## OKR 回顾素材（需人工补充目标与成效）',
        '任务记录不等同于 OKR；以下仅汇总可用于撰写 KR 的成果证据。', '');
      for(const tag of tags) {
        const related=done.filter(t=>(t.tags.length?t.tags:['未分类']).includes(tag.tag));
        lines.push(`### ${oneLine(tag.tag)}`,'- O：[待补充：希望实现的业务 / 技术目标]',
          `- KR 成果记录：${tag.total} 项任务中已完成 ${tag.done} 项。`,
          ...related.map(t=>`  - ${oneLine(t.description)}`),
          '- 目标值 / 实际值 / 业务影响：[待补充]', '');
      }
      if(!tags.length) lines.push('- 暂无成果记录，请先记录任务。', '');
    }
    lines.push('## 风险与需要协助', '- [待补充]', '', '## 下一周期计划', '- [待补充]', '');
    return lines.join('\n');
  }
  const api={range,shift,summarize,report,tagSummary,tasksForDay};
  if(typeof module!=='undefined' && module.exports) module.exports=api;
  else root.TaskReports=api;
})(globalThis);
