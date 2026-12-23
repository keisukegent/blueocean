// Manual Beds24 sync.  npm run sync:beds24 -- [--full]
// --full re-reads ~4 years of bookings (first run does this automatically).
// Beds24 limits requests per 5 minutes; from the command line there is no time limit, so the
// script waits for the allowance to refill and runs until the whole sync is done.
import { syncBeds24 } from "../src/lib/sync/jobs";
import { adminClient, flag, need } from "./_env";

syncBeds24(adminClient(), need("BEDS24_REFRESH_TOKEN"), { full: flag("full"), budgetMs: 6 * 60 * 60 * 1000 })
  .then((s) => console.log("完了", s))
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
