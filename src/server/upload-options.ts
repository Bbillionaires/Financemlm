import "server-only";
import { DOCUMENT_CATEGORIES } from "./catalog/defaults";
import { ACCEPT_ATTRIBUTE } from "./documents/inspect";
import { rule } from "./rules";
export const uploadOptions = async () => ({ accept: ACCEPT_ATTRIBUTE, maxMb: await rule("maxUploadMb") });
export const categoryOptions = Object.entries(DOCUMENT_CATEGORIES).map(([value, c]) => ({ value, label: c.label }));
