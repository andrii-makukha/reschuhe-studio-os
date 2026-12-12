export async function register() {
  if(process.env.NEXT_RUNTIME==='nodejs'&&process.env.RS_RUNTIME_INSTANCE&&process.env.RS_LOCAL_ORIGIN) {
    const {startPickupMailWorker}=await import('./server/document-mail/pickup-worker');
    startPickupMailWorker();
    const {startShiftControlWorker}=await import('./server/shifts/control-worker');
    startShiftControlWorker();
  }
}
