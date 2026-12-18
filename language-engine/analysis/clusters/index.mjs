// Public surface of the repetition clusters (package M1b-A). Other modules import from here, not from the files inside.

export {
  ALL_CLUSTER_KINDS,
  CLUSTER_AREAS,
  CLUSTER_KINDS,
  clusterKeyOf,
  hintRuleKey,
  wordTargetKey,
} from './cluster-kinds.mjs';
export { ClusterEngine, createDefaultStrategies } from './cluster-engine.mjs';
export { createClusterHandlers } from './handlers.mjs';
export { ClusterRuntime } from './cluster-runtime.mjs';
export { DecisionMatcher, applyDecisionsToFindings } from './decision-matcher.mjs';
export { DecisionInputError, ReviewDecisionStore, decisionIdOf } from './review-decision-store.mjs';
export { CLUSTER_EQUIVALENCE, equivalenceOf } from './equivalence.mjs';
