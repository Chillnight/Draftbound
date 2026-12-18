// Ordered list of Part A hints (decision E14; entry type FindingRegistryEntry in contracts.mjs). Owned by the integrator.
// Order is fixed and only appended to: DB-ANALYSIS-0001, -0003, -0004. DB-ANALYSIS-0004 (narrator person, package M3-7) is
// appended last and stays off by default. DB-ANALYSIS-0002 (tense switch) is not part of stage 1: it
// did not pass the independent measurement twice; its id stays reserved and it is added here when it passes.
import { AddressSwitchDetector } from './address-switch.mjs';
import { ConditionalDensityDetector } from './conditional-density.mjs';
import { PersonSwitchDetector } from './person-switch.mjs';
import { ADDRESS_SWITCH_TEXTS } from './texts/address-switch-texts.mjs';
import { CONDITIONAL_DENSITY_TEXTS } from './texts/conditional-density-texts.mjs';
import { PERSON_SWITCH_TEXTS } from './texts/person-switch-texts.mjs';

export const FINDING_REGISTRY = Object.freeze([
  Object.freeze({ detector: new AddressSwitchDetector(), texts: ADDRESS_SWITCH_TEXTS }),
  Object.freeze({ detector: new ConditionalDensityDetector(), texts: CONDITIONAL_DENSITY_TEXTS }),
  Object.freeze({ detector: new PersonSwitchDetector(), texts: PERSON_SWITCH_TEXTS }),
]);
