// npm run refresh: the same refresh as the dashboard's button, with its output in the terminal.
import { refresh, STEPS } from './refresh-lib.mjs';

let shown = 0;
try {
  const warnings = await refresh({
    onProgress: ({ step, label }) => {
      if (step !== shown) console.log(`\n== Step ${step} of ${STEPS.length}: ${label}`);
      shown = step;
    },
    onOutput: line => console.log(line),
  });
  for (const w of warnings) console.warn(`WARNING: ${w}`);
  console.log('\nDone: public/data.json is up to date.');
} catch (err) {
  console.error(`\n${err.message}\nThe dashboard data was not changed.`);
  process.exitCode = 1;
}
