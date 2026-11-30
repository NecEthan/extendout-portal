import "./globals.css";
import type { Metadata } from "next";
import localFont from "next/font/local";
import { cn } from "@/lib/utils";
import { QueryProvider } from "@/components/providers/QueryProvider";

// Self-hosted (Latin subset, variable weight; both SIL Open Font License)
// rather than next/font/google, which downloads the fonts during the build:
// Google's responses sometimes break the build ("next/font/google queries
// have exactly one entry"), failing CI and Railway deploys.
const inter = localFont({
  src: "./fonts/inter-latin.woff2",
  weight: "100 900",
  variable: "--font-sans",
});
const montserrat = localFont({
  src: "./fonts/montserrat-latin.woff2",
  weight: "500 700",
  variable: "--font-montserrat",
});

export const metadata: Metadata = {
  title: "ExtendOut Portal",
  description: "ExtendOut Design & Build project portal",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={cn("font-sans", inter.variable, montserrat.variable)}
      // Browser extensions (e.g. Cap) add attributes to <html> before React
      // loads; ignore those mismatches on this element only.
      suppressHydrationWarning
    >
      <body>
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
