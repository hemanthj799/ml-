export enum NodeLabel {
  MULE = 'MULE',
  SUSPICIOUS = 'SUSPICIOUS',
  NORMAL = 'NORMAL',
}

export interface NodeData {
  id: string;
  risk_score: number;
  label: NodeLabel;
}

export interface EdgeData {
  source: string;
  target: string;
  amount: number;
  timestamp: string;
}

export interface GraphData {
  nodes: { data: NodeData }[];
  edges: { data: EdgeData }[];
}

export interface Reason {
  feature: string;
  shap: number;
  direction: number; // 1 for increase, -1 for decrease
}

export interface NodeDetail {
  node_id: string;
  risk_score: number;
  label: NodeLabel;
  confidence: number;
  top_reasons: Reason[];
}

export interface InjectResponse {
  injected_nodes: string[];
}
