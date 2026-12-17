// frontend/app/layout.tsx
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// True when the server reads the local Firestore emulator (start_local sets
// FIRESTORE_EMULATOR_HOST in frontend/.env.local) rather than production.
// Drives the banner and tab-title prefix below, so local data is never
// mistaken for production. Production never sets it.
const usingEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);

export const metadata: Metadata = {
  title: `${usingEmulator ? "[LOCAL] " : ""}N.E.R.D. — NCADEMI EdTech Researcher`,
  description: "NCADEMI EdTech Directory Management Interface",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body
        className="min-h-full flex flex-col"
        // IntegratedListPanel subtracts this from its full-screen height.
        style={usingEmulator ? ({ "--env-banner-h": "2rem" } as React.CSSProperties) : undefined}
      >
        {usingEmulator && (
          <div
            role="note"
            className="flex h-8 flex-shrink-0 items-center justify-center border-b border-amber-400 bg-amber-100 px-4 text-sm font-semibold text-amber-950"
          >
            Local data (Firestore emulator). Changes here do not affect production.
          </div>
        )}
        {children}
      </body>
    </html>
  );
}