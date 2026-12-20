import type {ProjectReviewUpdate,SprintReview,SprintReviewContext} from './types';

export const decisionHistoryLimit=6;
type Source={review:SprintReview;entry:ProjectReviewUpdate};
export type DecisionHistory={decision?:Source;next?:Source;incomplete:boolean};

/** Use the existing authorized review reads, retaining only this project's matching update. */
export async function projectDecisionHistory(initial:SprintReviewContext,boardId:string,load:(id:string)=>Promise<SprintReviewContext>):Promise<DecisionHistory>{
 const history:DecisionHistory={incomplete:false};
 if(!initial.boards.some(board=>board.id===boardId))return history;
 const reviews=[...initial.reviews].sort((a,b)=>b.review_date.localeCompare(a.review_date)||Number(b.id===initial.selected_review_id)-Number(a.id===initial.selected_review_id)||a.id.localeCompare(b.id));
 for(const review of reviews.slice(0,decisionHistoryLimit)){
  let source:SprintReviewContext;
  try{source=review.id===initial.selected_review_id?initial:await load(review.id);}catch{return {...history,incomplete:true};}
  if(source.selected_review_id!==review.id||source.season_id!==initial.season_id||!source.boards.some(board=>board.id===boardId))return {...history,incomplete:true};
  const entry=source.updates.find(update=>update.board_id===boardId&&update.review_id===review.id);
  if(!entry)continue;
  const workflow=entry.decision_workflow;
  if(!history.decision&&(workflow?.status==='recorded'||(!workflow&&!entry.unresolved&&entry.reported_decision.trim())))history.decision={review,entry};
  if(!history.next&&(entry.next_test.trim()||entry.unresolved||workflow?.status==='comparing'||workflow?.status==='reopened'))history.next={review,entry};
  if(history.decision&&history.next)return history;
 }
 return {...history,incomplete:initial.reviews_limit_reached||reviews.length>decisionHistoryLimit};
}
