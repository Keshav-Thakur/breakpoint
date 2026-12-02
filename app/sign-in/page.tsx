import Link from "next/link";
import { ArrowRight } from "lucide-react";
import LearningShell from "../../components/LearningShell";
import LearnerAccess from "../../components/LearnerAccess";

export default function LearnerSignInPage() {
  return <LearningShell active="">
    <div className="learning-intro">
      <span className="eyebrow">LEARNER ACCESS</span>
      <h1>Sign in to your learner account.</h1>
      <p>Use your administrator-issued access key to manage cloud copies of your work.</p>
    </div>
    <LearnerAccess />
    <div className="learning-notice">
      <strong>Continue with the local trial.</strong> Your workspace stays in this browser unless you explicitly upload it. Clearing browser data, storage eviction, or private browsing can remove local work.
    </div>
    <Link href="/lab/01" className="primary-button">Continue to local trial <ArrowRight size={15} /></Link>
  </LearningShell>;
}
