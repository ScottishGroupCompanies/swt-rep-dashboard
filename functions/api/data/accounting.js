import { handle } from "../../../api/data/accounting.js";
import { pagesFunction } from "../../../api/lib/pages.js";

export const onRequest = pagesFunction(handle);
