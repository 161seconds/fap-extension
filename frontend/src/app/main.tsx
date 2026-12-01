import { createRoot } from "react-dom/client";
import { SchedulePopup } from "../features/schedule/SchedulePopup.tsx";
import "../styles/popup.css";

createRoot(document.getElementById("root")!).render(<SchedulePopup />);
