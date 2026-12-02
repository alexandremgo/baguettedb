/** Central registry of the app's chrome icons (Lucide). UI chrome — controls, navigation, empty states — draws
 *  from here so stroke style stays consistent; emoji or symbols coming from user data (bdb names, formula display
 *  content) are content, never replaced by icons. Add icons as named re-exports, keeping the list alphabetical. */

export type { LucideIcon } from "lucide-react";

export {
  ArrowDownUp,
  Bold,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Columns3,
  Copy,
  Database,
  Ellipsis,
  GripVertical,
  History,
  Inbox,
  IndentDecrease,
  IndentIncrease,
  Info,
  KeyRound,
  ListTodo,
  Menu as MenuIcon,
  Moon,
  Pencil,
  Plus,
  Redo2,
  RefreshCw,
  Rows3,
  ShieldCheck,
  SquareKanban,
  Sun,
  Table2,
  Undo2,
  UnfoldVertical,
  Users,
  X,
} from "lucide-react";
