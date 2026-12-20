import {workGroup,type Context,type Task} from './service';

export const attentionLabels={blocked:'Blocked',overdue:'Overdue',unassigned:'Unassigned',missingDue:'Missing due date',waiting:'Waiting on dependency'} as const;
export type AttentionKind=keyof typeof attentionLabels;
const attentionKinds=Object.keys(attentionLabels) as AttentionKind[];
export const workGroups=['Overdue','Today','This week','Blocked','Later','Done'] as const;

export function canSeeAttention(data:Context){
 return data.can_write===true&&(data.can_manage_tasks===true||data.can_manage===true);
}

export function attentionFlags(t:Task,today:string,waiting=false):AttentionKind[]{
 if(t.status==='done')return [];
 return attentionKinds.filter(flag=>flag==='blocked'?t.status==='blocked':
  flag==='overdue'?Boolean(t.due_date&&t.due_date<today):
  flag==='unassigned'?t.owner_ids.length===0:
  flag==='waiting'?waiting&&t.status!=='backlog':!t.due_date&&['todo','in_progress','blocked'].includes(t.status));
}

function onActiveBoards(data:Context){
 const active=new Set(data.boards.filter(b=>b.active).map(b=>b.id));
 return data.tasks.filter(t=>active.has(t.board_id));
}

function byDeadline(a:Task,b:Task){
 if(a.due_date!==b.due_date)return (a.due_date||'9999').localeCompare(b.due_date||'9999');
 return a.title.localeCompare(b.title)||a.id.localeCompare(b.id);
}

export function myCards(data:Context,today:string){
 return onActiveBoards(data).filter(t=>t.owner_ids.includes(data.user_id)).sort(byDeadline)
  .map(task=>({task,group:task.status==='done'?'Done':workGroup(task,today)}));
}

export type AttentionReference={id:string;title:string;task?:Task};
export function attentionCards(data:Context,today:string){
 if(!canSeeAttention(data))return [];
 const active=onActiveBoards(data);
 const full=new Map(active.map(t=>[t.id,t]));
 const visible=new Map((data.dependency_tasks??[]).map(t=>[t.id,t]));
 for(const task of active)visible.set(task.id,task);
 const waiting=new Map<string,AttentionReference[]>(), holding=new Map<string,AttentionReference[]>();
 const ref=(t:Pick<Task,'id'|'title'>):AttentionReference=>({id:t.id,title:t.title,task:full.get(t.id)});
 const append=(map:Map<string,AttentionReference[]>,id:string,value:AttentionReference)=>{
  const list=map.get(id)??[];if(!list.some(t=>t.id===value.id))list.push(value);map.set(id,list);
 };
 for(const edge of data.dependencies??[]){
  const before=visible.get(edge.predecessor_task_id),after=visible.get(edge.successor_task_id);
  if(!before||!after||before.board_id!==edge.board_id||after.board_id!==edge.board_id||before.status==='done'||after.status==='done'||after.status==='backlog')continue;
  append(waiting,after.id,ref(before));
  append(holding,before.id,ref(after));
 }
 const rank=(flags:AttentionKind[])=>flags.includes('blocked')?0:flags.includes('overdue')?1:flags.includes('waiting')?2:3;
 return active.map(task=>{
  const prerequisites=waiting.get(task.id)??[], successors=holding.get(task.id)??[];
  return {task,flags:attentionFlags(task,today,prerequisites.length>0),prerequisites,successors};
 }).filter(entry=>entry.flags.length>0).sort((a,b)=>rank(a.flags)-rank(b.flags)||byDeadline(a.task,b.task));
}
