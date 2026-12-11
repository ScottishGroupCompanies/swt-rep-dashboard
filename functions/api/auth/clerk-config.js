import { handle } from "../../../api/auth/clerk-config.js";
import { pagesFunction } from "../../../api/lib/pages.js";

export const onRequest = pagesFunction(handle);
