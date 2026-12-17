// The PDF lives at public/<BROCHURE_FILENAME>. When you publish a new brochure,
// save it under a NEW name (e.g. ATSN_Robotics_Company_Profile_Mar-2027.pdf),
// delete the old file, and update BROCHURE_EDITION below. A brand-new URL is the
// only thing every browser (incl. iPhone Safari, which names downloads after
// the URL) treats as a different file, so nobody gets a cached or older copy.
// Old /brochure.pdf links redirect to the current file (see next.config.ts).
export const BROCHURE_EDITION = "Dec-2026";

export const BROCHURE_FILENAME = `ATSN_Robotics_Company_Profile_${BROCHURE_EDITION}.pdf`;
export const BROCHURE_URL = `/${BROCHURE_FILENAME}`;
