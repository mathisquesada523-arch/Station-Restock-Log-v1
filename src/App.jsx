import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import AuthProvider from './auth/AuthProvider.jsx';
import AppShell from './components/AppShell.jsx';
import RequireAccess from './components/RequireAccess.jsx';
import Home from './pages/Home.jsx';
import SignIn from './pages/SignIn.jsx';
import ChangePassword from './pages/ChangePassword.jsx';
import Announcements from './pages/Announcements.jsx';
import NotFound from './pages/NotFound.jsx';
import UsageLog from './pages/emt/UsageLog.jsx';
import { Loading } from './components/ui.jsx';

// Staff screens load on demand so the EMT log stays small and fast on a phone.
const MyStock = lazy(() => import('./pages/supervisor/MyStock.jsx'));
const Stations = lazy(() => import('./pages/supervisor/Stations.jsx'));
const StationDetail = lazy(() => import('./pages/supervisor/StationDetail.jsx'));
const Walkthrough = lazy(() => import('./pages/supervisor/Walkthrough.jsx'));
const Spots = lazy(() => import('./pages/supervisor/Spots.jsx'));
const Needs = lazy(() => import('./pages/supervisor/Needs.jsx'));
const Restock = lazy(() => import('./pages/supervisor/Restock.jsx'));
const Review = lazy(() => import('./pages/supervisor/Review.jsx'));
const Receive = lazy(() => import('./pages/supervisor/Receive.jsx'));
const Vpm = lazy(() => import('./pages/supervisor/Vpm.jsx'));
const OxygenSwap = lazy(() => import('./pages/supervisor/OxygenSwap.jsx'));
const OxygenBottles = lazy(() => import('./pages/supervisor/OxygenBottles.jsx'));
const BottleMove = lazy(() => import('./pages/supervisor/BottleMove.jsx'));
const MogFill = lazy(() => import('./pages/supervisor/MogFill.jsx'));
const AddItems = lazy(() => import('./pages/supervisor/AddItems.jsx'));
const StationReport = lazy(() => import('./pages/fto/StationReport.jsx'));
const FtoReports = lazy(() => import('./pages/supervisor/FtoReports.jsx'));
const People = lazy(() => import('./pages/admin/People.jsx'));
const Supplies = lazy(() => import('./pages/admin/Supplies.jsx'));
const Par = lazy(() => import('./pages/admin/Par.jsx'));
const Eom = lazy(() => import('./pages/eom/Eom.jsx'));
const EomCheck = lazy(() => import('./pages/eom/EomCheck.jsx'));
const RigCheck = lazy(() => import('./pages/rig/RigCheck.jsx'));
const RigChecks = lazy(() => import('./pages/rig/RigChecks.jsx'));
const EomRoster = lazy(() => import('./pages/eom/EomRoster.jsx'));
const EomPrint = lazy(() => import('./pages/eom/EomPrint.jsx'));

const guard = (perm, el) => (
  <RequireAccess perm={perm}>
    <Suspense fallback={<Loading />}>{el}</Suspense>
  </RequireAccess>
);

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<Home />} />
            <Route path="announcements" element={guard(null, <Announcements />)} />
            <Route path="log" element={guard(null, <UsageLog />)} />
            <Route path="signin" element={<SignIn />} />
            <Route path="eom" element={guard(null, <Eom />)} />
            <Route path="eom/check" element={guard(null, <EomCheck />)} />
            <Route path="rig" element={guard(null, <RigCheck />)} />
            <Route path="vpm/rig-checks" element={guard('walkthrough.write', <RigChecks />)} />
            <Route path="eom/roster" element={guard('walkthrough.write', <EomRoster />)} />
            <Route path="eom/print" element={guard('admin.manage', <EomPrint />)} />
            <Route path="change-password" element={guard(null, <ChangePassword />)} />
            <Route path="stock" element={guard('stock.read_home', <MyStock />)} />
            <Route path="stations" element={guard('stock.read_all', <Stations />)} />
            <Route path="stations/:id" element={guard('stock.read_all', <StationDetail />)} />
            <Route path="stations/:id/spots" element={guard('walkthrough.write', <Spots />)} />
            <Route path="stations/:id/count" element={guard('walkthrough.write', <Walkthrough />)} />
            <Route path="stations/:id/walkthrough" element={guard('walkthrough.write', <Walkthrough />)} />
            <Route path="stations/:id/restock" element={guard('walkthrough.write', <Restock />)} />
            <Route path="stations/:id/receive" element={guard('walkthrough.write', <Receive />)} />
            <Route path="stations/:id/add" element={guard('walkthrough.write', <AddItems />)} />
            <Route path="stations/:id/oxygen" element={guard('walkthrough.write', <OxygenSwap />)} />
            <Route path="vpm" element={guard('walkthrough.write', <Vpm />)} />
            <Route path="oxygen" element={guard('stock.read_all', <OxygenBottles />)} />
            <Route path="oxygen/move" element={guard('walkthrough.write', <BottleMove />)} />
            <Route path="oxygen/mog" element={guard('walkthrough.write', <MogFill />)} />
            <Route path="needs" element={guard(['walkthrough.write', 'logs.read_all'], <Needs />)} />
            <Route path="report" element={guard('report.submit', <StationReport />)} />
            <Route path="fto-reports" element={<Navigate replace to="/needs/fto-reports" />} />
            <Route path="needs/fto-reports" element={guard('walkthrough.write', <FtoReports />)} />
            <Route path="review" element={guard('logs.read_all', <Review />)} />
            <Route path="admin/people" element={guard('admin.manage', <People />)} />
            <Route path="admin/supplies" element={guard('admin.manage', <Supplies />)} />
            <Route path="admin/par" element={<Navigate replace to="/admin/supplies/par" />} />
            <Route path="admin/supplies/par" element={guard('admin.manage', <Par />)} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
