import { handle } from "../../../api/data/dispute-attachment.js";
import { pagesFunction } from "../../../api/lib/pages.js";

export const onRequest = pagesFunction(handle);
