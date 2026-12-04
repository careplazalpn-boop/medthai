import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/context/AuthContext";
import HamburgerMenu from "./components/HamburgerMenu";
import HerbRoomAlerter from "./components/HerbRoomAlerter";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "แพทย์แผนไทยศูนย์บริการสาธารณสุขเทศบาลเมืองลำพูน",
  description: "ระบบคิวนวดแพทย์แผนไทย",
};

// Props interface สำหรับ RootLayout
interface LayoutProps {
  children: React.ReactNode;
  eaDir: string; // ไม่ optional เพื่อให้ตรงกับ type ของ Next.js
}

export default function RootLayout({
  children,
  eaDir = "ltr", // กำหนด default value
}: LayoutProps) {
  return (
    <html lang="en" dir={eaDir}>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <AuthProvider>
          <HamburgerMenu />
          <HerbRoomAlerter />
          {children}
        </AuthProvider>
      </body>
    </html>
  );
}