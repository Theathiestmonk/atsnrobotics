import { BrochureView } from "./BrochureView";
import { createPageMetadata } from "../lib/seo";

export const metadata = createPageMetadata({
  title: "Brochure - ATSN Robotics",
  description:
    "Download the official ATSN Robotics brochure. Learn about our Argo fleet of autonomous service robots for hospitality, retail, and live events.",
  path: "/brochure",
  keywords: [
    "ATSN Robotics brochure",
    "autonomous robot brochure",
    "Argo robot PDF",
    "robotics product catalog",
  ],
});

export default function BrochurePage() {
  return <BrochureView />;
}
