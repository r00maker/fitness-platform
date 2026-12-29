import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { SessionProvider, useSession } from "./lib/session";
import { Layout } from "./components/ui";
import { ChooseStudio, SignIn } from "./pages/SignIn";
import { Home } from "./pages/Home";
import { Schedule } from "./pages/Schedule";
import { ClassPage } from "./pages/ClassPage";
import { Clients } from "./pages/Clients";
import { Packages } from "./pages/Packages";
import { Sales } from "./pages/Sales";
import { ClassTypes } from "./pages/ClassTypes";
import { Templates } from "./pages/Templates";
import { Rooms } from "./pages/Rooms";
import { StudioRules } from "./pages/StudioRules";
import { Team } from "./pages/Team";
import { MyPay, Payroll } from "./pages/Payroll";
import { Reports } from "./pages/Reports";
import { Fees } from "./pages/Fees";
import { Leads } from "./pages/Leads";
import { Shop } from "./pages/Shop";
import { Pickups } from "./pages/Pickups";
import { Inbox } from "./pages/Inbox";
import { Tell } from "./pages/Tell";
import { Marketing } from "./pages/Marketing";
import { Automations } from "./pages/Automations";
import { ClientPage } from "./pages/ClientPage";
import { Cover } from "./pages/Cover";
import { BookingPage, Closures, Features, Payments, StudioDetails } from "./pages/SetupMore";
import { Feedback, ReviewsPage } from "./pages/Feedback";
import { Preferences } from "./pages/Preferences";

function Gate() {
  const { loading, signedIn, studio } = useSession();
  if (loading && !signedIn) return <main className="gate"><p className="loading">Opening…</p></main>;
  if (!signedIn) return <SignIn />;
  if (!studio) return <ChooseStudio />;
  // The client directory is for owners and admins (the API checks too).
  const manager = studio.role === "owner" || studio.role === "admin";
  return (
    <Layout key={studio.id}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/schedule" element={<Schedule />} />
        <Route path="/classes/:id" element={<ClassPage />} />
        {(manager || studio.role === "instructor") && <Route path="/cover" element={<Cover />} />}
        {manager && <Route path="/clients" element={<Clients />} />}
        {manager && <Route path="/clients/:id" element={<ClientPage />} />}
        {manager && <Route path="/packages" element={<Packages />} />}
        {manager && <Route path="/sales" element={<Sales />} />}
        {manager && <Route path="/class-types" element={<ClassTypes />} />}
        {manager && <Route path="/templates" element={<Templates />} />}
        {manager && <Route path="/locations" element={<Rooms />} />}
        {manager && <Route path="/rules" element={<StudioRules />} />}
        {manager && <Route path="/studio-details" element={<StudioDetails />} />}
        {manager && <Route path="/payments" element={<Payments />} />}
        {manager && <Route path="/booking-page" element={<BookingPage />} />}
        {manager && <Route path="/closures" element={<Closures />} />}
        {manager && <Route path="/features" element={<Features />} />}
        {manager && <Route path="/team" element={<Team />} />}
        {manager && <Route path="/payroll" element={<Payroll />} />}
        {manager && <Route path="/reports" element={<Reports />} />}
        {manager && <Route path="/fees" element={<Fees />} />}
        {manager && <Route path="/leads" element={<Leads />} />}
        {manager && <Route path="/shop" element={<Shop />} />}
        {manager && <Route path="/marketing" element={<Marketing />} />}
        {manager && <Route path="/automations" element={<Automations />} />}
        {(manager || studio.role === "front_desk") && <Route path="/feedback" element={<Feedback />} />}
        {(manager || studio.role === "instructor") && <Route path="/reviews" element={<ReviewsPage />} />}
        {(manager || studio.role === "front_desk") && <Route path="/pickups" element={<Pickups />} />}
        {(manager || studio.role === "front_desk") && <Route path="/inbox" element={<Inbox />} />}
        {(manager || studio.role === "front_desk") && <Route path="/tell" element={<Tell />} />}
        {(studio.role === "instructor" || studio.role === "front_desk") && <Route path="/my-pay" element={<MyPay />} />}
        <Route path="/preferences" element={<Preferences />} />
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
