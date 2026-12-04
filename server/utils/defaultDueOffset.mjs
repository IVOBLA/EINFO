import {operationalPolicy} from "../services/configOperationalPolicy.mjs";
export async function getDefaultDueOffsetMinutes(){
  return (await operationalPolicy.get()).taskDueMinutes;
}
