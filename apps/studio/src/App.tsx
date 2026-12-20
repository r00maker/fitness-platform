import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { SessionProvider, useSession } from "./lib/session";
import { Layout } from "./components/ui";
import { ChooseStudio, SignIn } from "./pages/SignIn";
import { Home } from "./pages/Home";
import { Schedule } from "./pages/Schedule";
import { ClassPage } from "./pages/ClassPage";

function Gate() {
  const { loading, signedIn, studio } = useSession();
  if (loading && !signedIn) return <main className="gate"><p className="loading">Opening…</p></main>;
  if (!signedIn) return <SignIn />;
  if (!studio) return <ChooseStudio />;
  return (
    <Layout key={studio.id}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/schedule" element={<Schedule />} />
        <Route path="/classes/:id" element={<ClassPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
        <Gate />
      </SessionProvider>
    </BrowserRouter>
  );
}
