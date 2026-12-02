import LearningShell from "../../components/LearningShell";
import AdminDashboard from "../../components/AdminDashboard";

export default function AdminPage() {
  return <LearningShell active="">
    <div className="learning-intro"><span className="eyebrow">ADMINISTRATION</span><h1>Access key management.</h1><p>Sign in with an authorized Supabase administrator account to issue or revoke learner keys.</p></div>
    <AdminDashboard />
  </LearningShell>;
}
