// Manual Beds24 sync.  npm run sync:beds24 -- [--full]
// --full re-reads ~4 years of bookings (first run does this automatically).
import { syncBeds24 } from "../src/lib/sync/jobs";
import { adminClient, flag, need } from "./_env";

syncBeds24(adminClient(), need("BEDS24_REFRESH_TOKEN"), { full: flag("full") })
  .then((s) => console.log("完了", s))
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
