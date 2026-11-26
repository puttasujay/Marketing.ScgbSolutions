import { BrowserRouter, Routes, Route } from "react-router-dom";
import Login from "@/components/auth/Login";
import BlogEditor from "./pages/CreateBlogs"; 
import BlogManager from "./pages/ManageBlogs"; 
import TestimonialForm from "./pages/Testimonials"; 
import CreateRole from "./pages/CreateRoles";
import ProtectedRoute from "@/context/ProtectedRoutes";
import { Toaster } from "@/components/ui/sonner";
import { UserProvider } from "@/context/UserContext";
import ManageRoles from "./pages/ManageRoles";
import NotFound from "./pages/NotFound";

export default function App() {
 return (
  <>
   <Toaster richColors position="top-right" />
   <UserProvider>
    <BrowserRouter>
     <Routes>
      {/* --- Login Page --- */}
      <Route path="/" element={<Login />} />
      
      {/* --- Blog Editor Page (Protected) --- */}
      <Route
       path="/blog-editor"
       element={
        <ProtectedRoute allowedRoles={["isAdmin", "isSales"]}>
         <BlogEditor />
        </ProtectedRoute>
       }
      />
      <Route
       path="/blog-manager"
       element={
        <ProtectedRoute allowedRoles={["isAdmin", "isSales"]}>
         <BlogManager />
        </ProtectedRoute>
       }
      />
      <Route
       path="/testimonials"
       element={
        <ProtectedRoute allowedRoles={["isAdmin", "isSales"]}>
         <TestimonialForm />
        </ProtectedRoute>
       }
      />

      {/* --- Create Role Page (Protected) --- */}
      <Route
       path="/create-role"
       element={
        <ProtectedRoute allowedRoles={["isAdmin", "isSales"]}>
         <CreateRole />
        </ProtectedRoute>
       }
      />
      
      <Route
       path="/manage-role"
       element={
        <ProtectedRoute allowedRoles={["isAdmin", "isSales"]}>
         <ManageRoles />
        </ProtectedRoute>
       }
      />

      {/* --- Not Found (also used for unauthorized role redirects) --- */}
      <Route path="/404" element={<NotFound />} />
      <Route path="*" element={<NotFound />} />

      </Routes>
    </BrowserRouter>
   </UserProvider>
  </>
 );
}