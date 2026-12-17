// When you replace public/brochure.pdf, bump BROCHURE_VERSION (e.g. to the new
// file's first 8 md5 chars: `md5 -q public/brochure.pdf | cut -c1-8`) and the
// edition label. The new URL forces every browser to fetch the new file instead
// of a cached copy, and the new file name stops users opening an older download.
export const BROCHURE_VERSION = "bce5f131";
export const BROCHURE_EDITION = "Dec-2026";

export const BROCHURE_URL = `/brochure.pdf?v=${BROCHURE_VERSION}`;
export const BROCHURE_FILENAME = `ATSN_Robotics_Company_Profile_${BROCHURE_EDITION}.pdf`;
