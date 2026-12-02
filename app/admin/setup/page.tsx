import LearningShell from "../../../components/LearningShell";
import AdminPasswordSetup from "../../../components/AdminPasswordSetup";

export default function AdminSetupPage() {
  return <LearningShell active="">
    <div className="learning-intro"><span className="eyebrow">ADMINISTRATION</span><h1>Set your password.</h1><p>Open your administrator invitation to set a password for Breakpoint.</p></div>
    <AdminPasswordSetup />
  </LearningShell>;
}
