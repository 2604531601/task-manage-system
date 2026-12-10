function renderReport(summary, kind, anchor, esc) {
  return `<div class="report-controls">
    <div class="report-periods">${[['week','周 · 周会'],['month','月 · 月报'],['half','半年 · OKR'],['year','年 · 总结']].map(([key,label])=>`<button class="${key===kind?'primary':'secondary'}" data-kind="${key}">${label}</button>`).join('')}</div>
    <div class="report-date"><button class="secondary" data-shift="-1" aria-label="上一统计周期">‹</button><input type="date" id="statsAnchor" aria-label="选择统计周期内任意日期" value="${anchor}"><button class="secondary" data-shift="1" aria-label="下一统计周期">›</button><button class="secondary" data-current>本周期</button><button class="secondary" data-refresh>↻ 刷新</button></div>
    </div><div class="report-heading"><h2>${summary.period.title}</h2><span>${summary.period.start} ～ ${summary.period.last}</span></div>
    <p class="stats-note">按任务开始日期归属周期，周一至周日为一周。展示当前状态；跨周期任务的全部计划人天计入开始周期，多标签分别计数。</p>
    <table class="stats-table"><thead><tr><th>标签</th><th>任务数</th><th>已完成</th><th>计划人天</th><th>完成率</th></tr></thead><tbody>${summary.tags.map(v=>`<tr><td><span class="chip">${esc(v.tag)}</span></td><td>${v.total}</td><td>${v.done}</td><td>${Number(v.effort.toFixed(2))}</td><td>${Math.round(v.done/v.total*100)}%<div class="bar"><i style="width:${v.done/v.total*100}%"></i></div></td></tr>`).join('')}</tbody></table>
    ${summary.tags.length?'':'<p class="empty">所选周期暂无任务。</p>'}
    <div class="report-heading"><h3>报告草稿</h3><div><button class="secondary" data-copy>复制报告</button> <button class="primary" data-download>下载 Markdown</button></div></div>
    <p class="stats-note">可编辑草稿再复制或下载。切换周期、刷新数据后会重新生成；请及时保存修改。报告仅反映当前任务记录，并非历史状态快照。</p>
    <textarea id="reportText" aria-label="报告草稿" rows="18">${esc(TaskReports.report(summary,kind))}</textarea>`;
}
