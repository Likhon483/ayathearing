import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AYAT Hearing Care | Order & Operations Portal",
  description: "Better Hearing, Better Life — E-commerce operations dashboard for AYAT Hearing Care.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
