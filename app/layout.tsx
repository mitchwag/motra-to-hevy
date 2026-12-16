import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Motra → Hevy importer",
  description: "Import a Motra workout export into Hevy. Runs entirely in your browser; your API key only goes to api.hevyapp.com.",
};

// In production the page may only talk to Hevy. (Dev needs websockets/eval for HMR, so the policy is production-only.)
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "worker-src 'self' blob:", // read-excel-file parses .xlsx in a blob: web worker
  "img-src 'self' data:",
  "connect-src https://api.hevyapp.com",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>{process.env.NODE_ENV === "production" && <meta httpEquiv="Content-Security-Policy" content={CSP} />}</head>
      <body>{children}</body>
    </html>
  );
}
