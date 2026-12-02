import { useCallback, useEffect, useRef, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import Navbar from "./components/Navbar.jsx";
import Toast from "./components/Toast.jsx";
import Modal from "./components/Modal.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import CareerGuidance from "./pages/CareerGuidance.jsx";
import JobPortal from "./pages/JobPortal.jsx";
import ResumeBuilder from "./pages/ResumeBuilder.jsx";
import SkillsRoadmap from "./pages/SkillsRoadmap.jsx";
import AccountAccess from "./pages/AccountAccess.jsx";
import AdminDashboard from "./pages/AdminDashboard.jsx";
import AccountSettings from "./pages/AccountSettings.jsx";
import { AuthProvider, useAuth } from "./context/AuthContext.jsx";
import { useLocalStorage } from "./hooks/useLocalStorage.js";
import { api } from "./services/api.js";
import { getJobMatch } from "./utils/jobMatcher.js";
import "./styles/global.css";

const blankProfile = {
  name: "",
  email: "",
  skills: [],
  interests: [],
  education: "Bachelor's degree",
  experience: "Entry",
  qualifications: "",
  preferred_location: "",
  preferred_career_id: null,
  phone: "",
  headline: "",
  bio: "",
  avatarUrl: "",
  linkedinUrl: "",
  githubUrl: "",
  portfolioUrl: "",
  resumeSummary: "",
  educationEntries: [],
  projects: [],
  certifications: [],
  profile_completion: 0,
};

const blankResume = () => ({
  name: "",
  email: "",
  phone: "",
  location: "",
  website: "",
  summary: "",
  education: [{ id: `${Date.now()}-education`, school: "", degree: "", year: "" }],
  skills: [],
  projects: [{ id: `${Date.now()}-project`, name: "", description: "" }],
  experience: "",
});

function AccountRoot() {
  const { user, loading: authLoading, error: authError, login, register, logout } = useAuth();
  const [notice, setNotice] = useState("");
  const [authDark, setAuthDark] = useLocalStorage("careerpath-auth-dark", false);
  const location = useLocation();
  const notify = useCallback((message) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3200);
  }, []);

  if (authLoading) return <main className="api-state"><p role="status">Connecting to CareerPath…</p></main>;
  if (!user) {
    return (
      <div className={authDark ? "dark-mode" : ""}>
        <Routes>
          <Route
            path="/login"
            element={<AccountAccess initialMode="login" onLogin={login} onRegister={register} notify={notify} dark={authDark} onThemeToggle={() => setAuthDark(!authDark)} connectionError={authError} />}
          />
          <Route
            path="/register"
            element={<AccountAccess initialMode="register" onLogin={login} onRegister={register} notify={notify} dark={authDark} onThemeToggle={() => setAuthDark(!authDark)} connectionError={authError} />}
          />
          <Route path="*" element={<Navigate to="/login" state={{ from: location }} replace />} />
        </Routes>
        <Toast message={notice} onClose={() => setNotice("")} />
      </div>
    );
  }

  return (
    <>
      <Workspace key={user.id} user={user} onSignOut={logout} notify={notify} />
      <Toast message={notice} onClose={() => setNotice("")} />
    </>
  );
}

function Workspace({ user, onSignOut }) {
  const [profile, setProfile] = useState({ ...blankProfile, name: user.name, email: user.email });
  const [careers, setCareers] = useState([]);
  const [skills, setSkills] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [savedJobs, setSavedJobs] = useState([]);
  const [applications, setApplications] = useState([]);
  const [roadmaps, setRoadmaps] = useState([]);
  const [resumes, setResumes] = useState([]);
  const [goals, setGoals] = useState([]);
  const [activities, setActivities] = useState([]);
  const [activeResumeId, setActiveResumeId] = useState(null);
  const [resume, setResume] = useState(blankResume);
  const [savedGuidance, setSavedGuidance] = useState(null);
  const [dark, setDark] = useLocalStorage("careerpath-dark-mode", false);
  const [toast, setToast] = useState("");
  const [requestError, setRequestError] = useState("");
  const [dataLoading, setDataLoading] = useState(true);
  const [jobToOpen, setJobToOpen] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const location = useLocation();
  const profileTimer = useRef(null);
  const resumeTimer = useRef(null);
  const profileRef = useRef(profile);
  const resumeRef = useRef(resume);
  const resumeIdRef = useRef(activeResumeId);
  const showToast = (message) => { setToast(message); window.setTimeout(() => setToast(""), 3200); };

  const refreshActivities = useCallback(async () => {
    try {
      const data = await api("/activities?limit=12");
      setActivities(data.activities || []);
    } catch {
      // Non-fatal background refresh
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadWorkspace() {
      setDataLoading(true);
      setRequestError("");
      try {
        const [
          profileData,
          careerData,
          skillData,
          jobData,
          savedData,
          applicationData,
          roadmapData,
          resumeData,
          assessmentData,
          goalData,
          activityData,
        ] = await Promise.all([
          api("/profile"),
          api("/careers"),
          api("/skills"),
          api("/jobs?limit=50"),
          api("/saved-jobs"),
          api("/applications?limit=50"),
          api("/roadmaps"),
          api("/resumes"),
          api("/careers/assessments?limit=1"),
          api("/goals"),
          api("/activities?limit=12"),
        ]);
        if (cancelled) return;
        const loadedProfile = {
          ...blankProfile,
          ...profileData.profile,
          preferred_location: profileData.profile.preferred_location || "",
          phone: profileData.profile.phone || "",
          headline: profileData.profile.headline || "",
          bio: profileData.profile.bio || "",
          avatarUrl: profileData.profile.avatarUrl || "",
          linkedinUrl: profileData.profile.linkedinUrl || "",
          githubUrl: profileData.profile.githubUrl || "",
          portfolioUrl: profileData.profile.portfolioUrl || "",
          resumeSummary: profileData.profile.resumeSummary || "",
          educationEntries: profileData.profile.educationEntries || [],
          projects: profileData.profile.projects || [],
          certifications: profileData.profile.certifications || [],
        };
        setProfile(loadedProfile);
        profileRef.current = loadedProfile;
        setCareers(careerData.careers);
        setSkills(skillData.skills.map((skill) => skill.name));
        setJobs(jobData.items);
        const latestAssessment = assessmentData.items[0];
        if (latestAssessment) {
          setSavedGuidance({
            inputs: latestAssessment.inputs,
            results: latestAssessment.recommendations
              .map((recommendation) => {
                const career = careerData.careers.find((item) => item.id === String(recommendation.id));
                return career ? { ...career, ...recommendation } : null;
              })
              .filter(Boolean)
              .sort((first, second) => second.score - first.score),
          });
        }
        setSavedJobs(savedData.jobs.map((job) => job.id));
        setApplications(applicationData.items);
        setRoadmaps(roadmapData.roadmaps);
        setGoals(goalData.goals || []);
        setActivities(activityData.activities || []);
        let userResumes = resumeData.resumes;
        if (!userResumes.length) {
          const created = await api("/resumes", { method: "POST", body: { title: "My resume", content: blankResume() } });
          userResumes = [created.resume];
        }
        if (cancelled) return;
        setResumes(userResumes);
        setActiveResumeId(userResumes[0].id);
        setResume(userResumes[0].content);
        resumeRef.current = userResumes[0].content;
        resumeIdRef.current = userResumes[0].id;
        setLoaded(true);
      } catch (error) {
        if (!cancelled) setRequestError(error.message || "Could not load your workspace from the API.");
      } finally {
        if (!cancelled) setDataLoading(false);
      }
    }
    loadWorkspace();
    return () => {
      cancelled = true;
      if (profileTimer.current) window.clearTimeout(profileTimer.current);
      if (resumeTimer.current) window.clearTimeout(resumeTimer.current);
    };
  }, []);

  const persistProfile = async (nextProfile) => {
    try {
      const response = await api("/profile", {
        method: "PUT",
        body: {
          name: nextProfile.name,
          email: nextProfile.email,
          education: nextProfile.education,
          experience: nextProfile.experience,
          qualifications: nextProfile.qualifications,
          preferredCareerId: nextProfile.preferred_career_id || null,
          preferredLocation: nextProfile.preferred_location || null,
          phone: nextProfile.phone || null,
          headline: nextProfile.headline || null,
          bio: nextProfile.bio || null,
          avatarUrl: nextProfile.avatarUrl || null,
          linkedinUrl: nextProfile.linkedinUrl || null,
          githubUrl: nextProfile.githubUrl || null,
          portfolioUrl: nextProfile.portfolioUrl || null,
          resumeSummary: nextProfile.resumeSummary || null,
          skills: nextProfile.skills,
          interests: nextProfile.interests,
          educationEntries: nextProfile.educationEntries,
          projects: nextProfile.projects,
          certifications: nextProfile.certifications,
        },
      });
      const updated = { ...blankProfile, ...response.profile, preferred_location: response.profile.preferred_location || "" };
      profileRef.current = updated;
      setProfile(updated);
      showToast("Profile saved.");
      refreshActivities();
    } catch (error) {
      setRequestError(error.message);
    }
  };

  const updateProfile = (nextValue, immediate = false) => {
    const nextProfile = typeof nextValue === "function" ? nextValue(profileRef.current) : nextValue;
    profileRef.current = nextProfile;
    setProfile(nextProfile);
    if (!loaded) return;
    if (profileTimer.current) window.clearTimeout(profileTimer.current);
    if (immediate) {
      persistProfile(nextProfile);
      return;
    }
    profileTimer.current = window.setTimeout(() => persistProfile(nextProfile), 500);
  };

  const changeSavedJob = async (job) => {
    const wasSaved = savedJobs.includes(job.id);
    setSavedJobs((current) => wasSaved ? current.filter((id) => id !== job.id) : [...current, job.id]);
    try {
      await api(`/saved-jobs/${job.id}`, { method: wasSaved ? "DELETE" : "POST" });
      showToast(wasSaved ? "Removed from saved jobs." : "Job saved to your shortlist.");
      if (!wasSaved) refreshActivities();
    } catch (error) {
      setSavedJobs((current) => wasSaved ? [...current, job.id] : current.filter((id) => id !== job.id));
      setRequestError(error.message);
    }
  };

  const applyForJob = async (job) => {
    if (applications.some((item) => String(item.jobId) === String(job.id))) {
      showToast("This job is already in your application tracker.");
      return;
    }
    try {
      const application = await api("/applications", { method: "POST", body: { jobId: job.id } });
      setApplications((current) => [{ ...application, job: { ...job } }, ...current]);
      showToast("Application added to your tracker.");
      refreshActivities();
    } catch (error) {
      setRequestError(error.message);
    }
  };

  const updateApplication = async (applicationId, changes) => {
    try {
      const updated = await api(`/applications/${applicationId}`, { method: "PATCH", body: changes });
      setApplications((current) => current.map((item) => item.id === applicationId ? { ...item, ...updated } : item));
      showToast("Application updated.");
      refreshActivities();
      return updated;
    } catch (error) {
      setRequestError(error.message);
      throw error;
    }
  };

  const removeApplication = async (application) => {
    try {
      await api(`/applications/${application.id}`, { method: "DELETE" });
      setApplications((current) => current.filter((item) => item.id !== application.id));
      showToast("Application removed from your tracker.");
    } catch (error) {
      setRequestError(error.message);
    }
  };

  const addGoal = async (title, targetDate) => {
    try {
      const res = await api("/goals", { method: "POST", body: { title, targetDate: targetDate || null } });
      setGoals((current) => [res.goal, ...current]);
      showToast("Career goal added.");
      refreshActivities();
    } catch (error) {
      setRequestError(error.message);
      throw error;
    }
  };

  const toggleGoal = async (goal) => {
    const next = !goal.isCompleted;
    setGoals((current) => current.map((item) => item.id === goal.id ? { ...item, isCompleted: next } : item));
    try {
      await api(`/goals/${goal.id}`, { method: "PATCH", body: { isCompleted: next } });
      if (next) refreshActivities();
    } catch (error) {
      setGoals((current) => current.map((item) => item.id === goal.id ? { ...item, isCompleted: !next } : item));
      setRequestError(error.message);
    }
  };

  const deleteGoal = async (goal) => {
    try {
      await api(`/goals/${goal.id}`, { method: "DELETE" });
      setGoals((current) => current.filter((item) => item.id !== goal.id));
      showToast("Goal removed.");
    } catch (error) {
      setRequestError(error.message);
    }
  };

  const toggleRoadmapStep = async (roadmap, step) => {
    const complete = !step.complete;
    setRoadmaps((current) => current.map((item) => item.id !== roadmap.id ? item : ({
      ...item,
      phases: item.phases.map((phase) => ({ ...phase, topics: phase.topics.map((topic) => topic.id === step.id ? { ...topic, complete } : topic) })),
    })));
    try {
      await api(`/roadmaps/${roadmap.id}/steps/${step.id}`, { method: "PATCH", body: { complete } });
      if (complete) refreshActivities();
    } catch (error) {
      setRequestError(error.message);
      setRoadmaps((current) => current.map((item) => item.id !== roadmap.id ? item : ({
        ...item,
        phases: item.phases.map((phase) => ({ ...phase, topics: phase.topics.map((topic) => topic.id === step.id ? { ...topic, complete: !complete } : topic) })),
      })));
    }
  };

  const selectResume = (selectedId) => {
    const selected = resumes.find((item) => item.id === selectedId);
    if (!selected) return;
    setActiveResumeId(selected.id);
    resumeIdRef.current = selected.id;
    setResume(selected.content);
    resumeRef.current = selected.content;
  };

  const createResume = async () => {
    try {
      const created = await api("/resumes", { method: "POST", body: { title: `Resume ${resumes.length + 1}`, content: blankResume() } });
      setResumes((current) => [created.resume, ...current]);
      setActiveResumeId(created.resume.id);
      resumeIdRef.current = created.resume.id;
      setResume(created.resume.content);
      resumeRef.current = created.resume.content;
      showToast("New resume created.");
    } catch (error) {
      setRequestError(error.message);
    }
  };

  const deleteResume = async () => {
    if (!activeResumeId) return;
    if (resumeTimer.current) {
      window.clearTimeout(resumeTimer.current);
      resumeTimer.current = null;
    }
    try {
      await api(`/resumes/${activeResumeId}`, { method: "DELETE" });
      const remaining = resumes.filter((item) => item.id !== activeResumeId);
      if (remaining.length) {
        setResumes(remaining);
        selectResume(remaining[0].id);
      } else {
        const created = await api("/resumes", { method: "POST", body: { title: "My resume", content: blankResume() } });
        setResumes([created.resume]);
        setActiveResumeId(created.resume.id);
        resumeIdRef.current = created.resume.id;
        setResume(created.resume.content);
        resumeRef.current = created.resume.content;
      }
      showToast("Resume deleted.");
    } catch (error) {
      setRequestError(error.message);
    }
  };

  const updateResume = (nextValue) => {
    const nextResume = typeof nextValue === "function" ? nextValue(resumeRef.current) : nextValue;
    resumeRef.current = nextResume;
    setResume(nextResume);
    if (!loaded || !resumeIdRef.current) return;
    if (resumeTimer.current) window.clearTimeout(resumeTimer.current);
    const resumeId = resumeIdRef.current;
    resumeTimer.current = window.setTimeout(async () => {
      try {
        await api(`/resumes/${resumeId}`, { method: "PUT", body: { content: nextResume } });
        setResumes((current) => current.map((item) => item.id === resumeId ? { ...item, content: nextResume } : item));
      } catch (error) {
        setRequestError(error.message);
      }
    }, 700);
  };

  const syncProfileToResume = () => {
    const synced = {
      ...resumeRef.current,
      name: profile.name || resumeRef.current.name,
      email: profile.email || resumeRef.current.email,
      phone: profile.phone || resumeRef.current.phone,
      location: profile.preferred_location || resumeRef.current.location,
      website: profile.portfolioUrl || profile.linkedinUrl || resumeRef.current.website,
      summary: profile.resumeSummary || profile.bio || resumeRef.current.summary,
      skills: profile.skills.length ? profile.skills : resumeRef.current.skills,
      education: profile.educationEntries?.length
        ? profile.educationEntries.map((e) => ({ id: e.id || `${Date.now()}`, school: e.school || "", degree: [e.degree, e.fieldOfStudy].filter(Boolean).join(" · "), year: e.graduationYear || "" }))
        : resumeRef.current.education,
      projects: profile.projects?.length
        ? profile.projects.map((p) => ({ id: p.id || `${Date.now()}`, name: p.title || "", description: [p.description, p.techStack ? `Tech: ${p.techStack}` : ""].filter(Boolean).join(" — ") }))
        : resumeRef.current.projects,
    };
    updateResume(synced);
    showToast("Synced profile details into your active resume.");
  };

  if (dataLoading) return <main className="api-state"><p role="status">Loading your secure workspace…</p></main>;
  if (requestError && !loaded) return <main className="api-state"><section className="panel"><p className="eyebrow">API CONNECTION</p><h1>Could not load your workspace</h1><p>{requestError}</p><p>Start the Python API, configure MySQL, and run the seed command, then reload.</p></section></main>;

  const redirectTarget = location.state?.from?.pathname && !["/login", "/register"].includes(location.state.from.pathname)
    ? location.state.from.pathname
    : "/";

  return (
    <div className={`app-shell ${dark ? "dark-mode" : ""}`}>
      <Navbar dark={dark} onThemeToggle={() => setDark(!dark)} account={{ ...user, ...profile }} onSignOut={() => onSignOut().catch((error) => setRequestError(error.message))} />
      <main className="main-area">
        {requestError && <p className="cloud-save-error" role="alert">{requestError}<button type="button" className="text-button" onClick={() => setRequestError("")}>Dismiss</button></p>}
        <Routes>
          <Route path="/login" element={<Navigate to={redirectTarget} replace />} />
          <Route path="/register" element={<Navigate to={redirectTarget} replace />} />
          <Route
            path="/"
            element={
              <Dashboard
                profile={profile}
                setProfile={updateProfile}
                applications={applications}
                savedJobs={savedJobs}
                roadmaps={roadmaps}
                jobs={jobs}
                careers={careers}
                savedGuidance={savedGuidance}
                goals={goals}
                activities={activities}
                onAddGoal={addGoal}
                onToggleGoal={toggleGoal}
                onDeleteGoal={deleteGoal}
                onSaveJob={changeSavedJob}
                onJobDetails={setJobToOpen}
              />
            }
          />
          <Route
            path="/guidance"
            element={
              <CareerGuidance
                profile={profile}
                setProfile={updateProfile}
                savedGuidance={savedGuidance}
                setSavedGuidance={(next) => { setSavedGuidance(next); refreshActivities(); }}
                careers={careers}
                skills={skills}
                notify={showToast}
              />
            }
          />
          <Route
            path="/jobs"
            element={
              <JobPortal
                profile={profile}
                jobs={jobs}
                careers={careers}
                savedJobs={savedJobs}
                applications={applications}
                onToggleSaved={changeSavedJob}
                onApply={applyForJob}
                onUpdateApplication={updateApplication}
                onRemoveApplication={removeApplication}
                notify={showToast}
              />
            }
          />
          <Route
            path="/resume"
            element={
              <ResumeBuilder
                resume={resume}
                resumes={resumes}
                activeResumeId={activeResumeId}
                skills={skills}
                setResume={updateResume}
                onSelectResume={selectResume}
                onCreateResume={createResume}
                onDeleteResume={deleteResume}
                notify={showToast}
              />
            }
          />
          <Route
            path="/roadmap"
            element={
              <SkillsRoadmap
                profile={profile}
                roadmaps={roadmaps}
                careers={careers}
                savedGuidance={savedGuidance}
                onToggleStep={toggleRoadmapStep}
              />
            }
          />
          <Route
            path="/account"
            element={
              <AccountSettings
                profile={profile}
                setProfile={updateProfile}
                careers={careers}
                skills={skills}
                onSyncToResume={syncProfileToResume}
                notify={showToast}
              />
            }
          />
          <Route path="/admin" element={user.role === "admin" ? <AdminDashboard careers={careers} /> : <Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <Toast message={toast} onClose={() => setToast("")} />
      <div className="dashboard-job-modal-mount">
        {jobToOpen && (
          <Modal open onClose={() => setJobToOpen(null)} title={jobToOpen.title}>
            <div className="job-modal-details">
              <p className="job-company">{jobToOpen.company} · {jobToOpen.location}</p>
              <p>{jobToOpen.description}</p>
              <p><strong>{jobToOpen.salary}</strong> · {jobToOpen.type}{jobToOpen.experienceLevel ? ` · ${jobToOpen.experienceLevel}` : ""}{getJobMatch(jobToOpen, profile.skills) > 0 && ` · ${getJobMatch(jobToOpen, profile.skills)}% match`}</p>
              <div className="job-skill-tags">{jobToOpen.skills.map((skill) => <span key={skill}>{skill}</span>)}</div>
              <button className="button button-primary apply-button" onClick={() => { applyForJob(jobToOpen); setJobToOpen(null); }}>Apply and track</button>
            </div>
          </Modal>
        )}
      </div>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <AccountRoot />
      </BrowserRouter>
    </AuthProvider>
  );
}