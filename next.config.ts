import type { NextConfig } from "next";
import { BROCHURE_URL } from "./app/lib/brochure";

const nextConfig: NextConfig = {
  images: {
    qualities: [75, 90],
  },
  async redirects() {
    return [
      {
        // Old brochure link -> current edition (never cached, so it always follows the latest)
        source: "/brochure.pdf",
        destination: BROCHURE_URL,
        permanent: false,
      },
      {
        source: "/activity/:path*",
        destination: "/brochure",
        permanent: false,
      },
      {
        source: "/:path*",
        has: [{ type: "host", value: "atsnai.com" }],
        destination: "https://www.atsnrobotics.com/:path*",
        permanent: true,
      },
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.atsnai.com" }],
        destination: "https://www.atsnrobotics.com/:path*",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      {
        // Each brochure edition has its own file name, so it can be cached forever
        source: "/ATSN_Robotics_Company_Profile_:edition.pdf",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/sonic-compressed.glb",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
