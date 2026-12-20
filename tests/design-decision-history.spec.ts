import {test,expect} from '@playwright/test';
import {projectDecisionHistory,decisionHistoryLimit} from '../src/planning/reviews/project-decision-history';
import type {ProjectReviewUpdate,SprintReviewContext} from '../src/planning/reviews/types';

function context(id:string,updates:Partial<ProjectReviewUpdate>[]=[]):SprintReviewContext{
 return {season_id:'season',selected_review_id:id,boards:[{id:'target'}],reviews_limit_reached:false,
 reviews:[{id:'recent',review_date:'2027-01-23'},{id:'middle',review_date:'2027-01-16'},{id:'old',review_date:'2027-01-09'}],
 updates:updates.map(update=>({board_id:'target',review_id:id,reported_decision:'',next_test:'',unresolved:false,...update}))} as SprintReviewContext;
}

test('new review can keep older decision and newer next test with separate source',async()=>{
 const calls:string[]=[];
 const result=await projectDecisionHistory(context('recent',[{next_test:'Check clearance'}]),'target',async id=>{
  calls.push(id);return id==='middle'?context(id,[{board_id:'unrelated',reported_decision:'Do not show'}]):context(id,[{reported_decision:'Use a narrow chassis'}]);
 });
 expect(calls).toEqual(['middle','old']);
 expect(result.decision?.review.id).toBe('old');
 expect(result.decision?.entry.reported_decision).toBe('Use a narrow chassis');
 expect(result.next?.review.id).toBe('recent');
 expect(result.incomplete).toBe(false);
});

test('unavailable newer history is not silently replaced with a potentially stale decision',async()=>{
 const result=await projectDecisionHistory(context('recent'),'target',async()=>{throw Error('Unavailable');});
 expect(result).toEqual({incomplete:true});
});

test('history requests stop at the cap',async()=>{
 const initial=context('recent');
 initial.reviews=Array.from({length:decisionHistoryLimit+2},(_,i)=>({...initial.reviews[0],id:i===0?'recent':String(i),review_date:`2027-01-${20-i}`}));
 let count=0;
 const result=await projectDecisionHistory(initial,'target',async id=>{count++;return context(id);});
 expect(count).toBe(decisionHistoryLimit-1);
 expect(result.incomplete).toBe(true);
});
