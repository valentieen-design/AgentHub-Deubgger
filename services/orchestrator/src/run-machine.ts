export type RunStatus='queued'|'planning'|'running'|'verifying'|'awaiting_approval'|'succeeded'|'failed'|'cancelled';
const transitions:Record<RunStatus,readonly RunStatus[]>={queued:['planning','cancelled'],planning:['running','failed','cancelled'],running:['verifying','failed','cancelled'],verifying:['awaiting_approval','succeeded','failed','cancelled'],awaiting_approval:['succeeded','cancelled'],succeeded:[],failed:[],cancelled:[]};
export interface RunRecord {id:string;tenantId:string;status:RunStatus;attempt:number;createdAt:string;updatedAt:string;revision:string}
export function transitionRun(run:RunRecord,next:RunStatus,now=new Date().toISOString()):RunRecord { if(!transitions[run.status].includes(next)) throw new Error(`Invalid run transition: ${run.status} -> ${next}`); return {...run,status:next,updatedAt:now}; }
export function allowedTransitions(status:RunStatus):readonly RunStatus[]{return transitions[status];}
