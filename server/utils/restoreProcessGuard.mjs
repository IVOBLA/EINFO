export function assertRestoreProcessesStopped(processes) {
  const active=Object.entries(processes).filter(([,p])=>p&&(p.running||p.starting||p.stopping||p.onceRunning)).map(([name])=>name);
  if(active.length)throw Object.assign(new Error("Vor Rücksicherung Prozesse stoppen: "+active.join(", ")),{status:409});
}
