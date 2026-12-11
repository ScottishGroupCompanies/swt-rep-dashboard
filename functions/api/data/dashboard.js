import { handle } from "../../../api/data/dashboard.js";
import { pagesFunction } from "../../../api/lib/pages.js";

export const onRequest = pagesFunction(handle);
