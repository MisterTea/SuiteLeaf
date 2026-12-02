/**
 * Forms stay in the file format. Home, menus, and the library hide them
 * until a build sets `VITE_SUITELEAF_FORMS=1`.
 */
export const formsEnabled = import.meta.env.VITE_SUITELEAF_FORMS === "1";

/**
 * SuiteMail is disabled inside SuiteLeaf for now (users run the standalone
 * SuiteMail app) until a build sets `VITE_SUITELEAF_MAIL=1`.
 */
export const mailEnabled = import.meta.env.VITE_SUITELEAF_MAIL === "1";
