import "../index.css";
import AppearanceProvider from "../appearance/AppearanceProvider";

export const metadata = {
  title: "Новая общага",
  description: "Система управления студентами общежития",
};

export default function RootLayout({ children }) {
  return (
    <html lang="ru">
      <body>
        <AppearanceProvider>{children}</AppearanceProvider>
      </body>
    </html>
  );
}
