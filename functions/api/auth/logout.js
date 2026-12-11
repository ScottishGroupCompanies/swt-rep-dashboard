import { handle } from "../../../api/auth/logout.js";
import { pagesFunction } from "../../../api/lib/pages.js";

export const onRequest = pagesFunction(handle);
