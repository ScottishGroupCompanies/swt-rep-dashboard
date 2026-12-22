import { handle } from "../../../api/ingest/quote-status.js";
import { pagesFunction } from "../../../api/lib/pages.js";

export const onRequest = pagesFunction(handle);
