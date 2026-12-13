export const QUALITY_MODALITIES = ['browser','mobile','api','visual','accessibility','performance','ai_evaluation','pdf','email','test_data'] as const;
export type QualityModality=typeof QUALITY_MODALITIES[number];
export type ModalityStatus='planned'|'experimental'|'supported'|'disabled';
export interface ModalityCapability {id:QualityModality;status:ModalityStatus;adapter:string|null;evidence:string[];limitations:string[]}
export const MODALITY_REGISTRY:readonly ModalityCapability[]=QUALITY_MODALITIES.map(id=>({id,status:'planned',adapter:null,evidence:[],limitations:['Execution adapter and conformance suite have not yet been implemented.']}));
export function getModality(id:QualityModality):ModalityCapability|undefined{return MODALITY_REGISTRY.find(item=>item.id===id);}
