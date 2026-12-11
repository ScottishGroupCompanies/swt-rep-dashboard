import { handle } from "../../../api/ingest/commission.js";
import { pagesFunction } from "../../../api/lib/pages.js";

export const onRequest = pagesFunction(handle);
