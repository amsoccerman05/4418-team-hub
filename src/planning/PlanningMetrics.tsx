import {attentionFlags,canSeeAttention} from './task-views';
import {localDate,type Context} from './service';

const labels={active:'Active',blocked:'Blocked',overdue:'Overdue',undated:'Missing due date',done:'Done',backlog:'Backlog'} as const;

function countCards(tasks:Context['tasks'],today:string){
 const counts={active:0,blocked:0,overdue:0,undated:0,done:0,backlog:0};
 for(const t of tasks){
  if(t.status==='done'){counts.done++;continue;}
  if(t.status==='backlog'){counts.backlog++;continue;}
  counts.active++;
  const flags=attentionFlags(t,today);
  if(flags.includes('blocked'))counts.blocked++;
  if(flags.includes('overdue'))counts.overdue++;
  if(flags.includes('missingDue'))counts.undated++;
 }
 return counts;
}

export function PlanningMetrics({data,actorId}:{data:Context;actorId:string}){
 if(data.user_id!==actorId||!canSeeAttention(data))return <p className="planning-empty">Planning metrics are available to mentors and planning leads.</p>;
 const today=localDate(),boards=data.boards.filter(b=>b.active);
 const visible=new Set(boards.map(b=>b.id));
 const tasks=data.tasks.filter(t=>visible.has(t.board_id));
 const cards=(counts:ReturnType<typeof countCards>)=><dl className="planning-counts">{(Object.keys(labels) as (keyof typeof labels)[]).map(k=><div key={k} data-metric={k}><dt>{labels[k]}</dt><dd>{counts[k]}</dd></div>)}</dl>;
 return <section className="planning-dashboard planning-metrics" aria-label="Planning metrics summary">
  <section className="planning-card" aria-labelledby="metrics-total">
   <h2 id="metrics-total">Season totals</h2>
   <p>Counts cover active boards you can view. Blocked, overdue and undated cards are subsets of active work and can overlap. Overdue means the due date has passed.</p>
   {cards(countCards(tasks,today))}
   <a className="planning-card-link" href="#planning/attention">Review cards needing attention</a>
  </section>
  <section className="planning-dashboard-boards" aria-labelledby="metrics-boards">
   <h2 id="metrics-boards">By board</h2>
   {boards.length? <div className="planning-grid">{boards.map(b=><section className="planning-card" key={b.id} aria-label={b.name}>
    <h3><a href={`#planning/boards/${b.id}`}>{b.name}</a></h3>
    {cards(countCards(tasks.filter(t=>t.board_id===b.id),today))}
   </section>)}</div>:<p className="planning-empty">No active boards in this season.</p>}
  </section>
 </section>;
}
