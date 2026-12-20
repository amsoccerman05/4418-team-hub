import {workGroup,type Context,type Task} from './service';

export const attentionLabels={blocked:'Blocked',overdue:'Overdue',unassigned:'Unassigned'} as const;
export type AttentionKind=keyof typeof attentionLabels;
const attentionKinds=Object.keys(attentionLabels) as AttentionKind[];
export const workGroups=['Overdue','Today','This week','Blocked','Later','Done'] as const;

export function canSeeAttention(data:Context){
 return data.can_write===true&&(data.can_manage_tasks===true||data.can_manage===true);
}

export function attentionFlags(t:Task,today:string):AttentionKind[]{
 if(t.status==='done')return [];
 return attentionKinds.filter(flag=>flag==='blocked'?t.status==='blocked':
  flag==='overdue'?Boolean(t.due_date&&t.due_date<today):t.owner_ids.length===0);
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

export function attentionCards(data:Context,today:string){
 if(!canSeeAttention(data))return [];
 return onActiveBoards(data).sort(byDeadline)
  .map(task=>({task,flags:attentionFlags(task,today)})).filter(entry=>entry.flags.length>0);
}
