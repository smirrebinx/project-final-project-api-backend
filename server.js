import express, { json } from "express";
import cors from "cors";
import mongoose from "mongoose";
import crypto from "crypto";
import bcrypt from "bcrypt";
import listEndpoints from "express-list-endpoints";
import moment from 'moment-timezone';
import { body, validationResult } from 'express-validator';
import rateLimit from "express-rate-limit";

const mongoUrl = process.env.MONGO_URL || "mongodb://127.0.0.1:27017/final-project-api";
mongoose.connect(mongoUrl);

// Defines the port the app will run on. Defaults to 8080, but can be overridden
// when starting the server. Example command to overwrite PORT env variable value:
// PORT=9000 npm start
const port = process.env.PORT || 8080;
const app = express();

// Render puts 3 proxies (Cloudflare plus its own load balancers) in front of the app; trust exactly
// those so req.ip (and rate limiting) is the client's IP and spoofed X-Forwarded-For values are ignored
app.set("trust proxy", 3);

// Define the allowed origins
const allowedOrigins = [
"https://michelle-wegler-technigo-finalproject.netlify.app",
"http://localhost:3000",
"http://localhost:5173"
];

// Middleware function to handle CORS
const corsOptions = {
  origin: (origin, callback) => {
    if (allowedOrigins.includes(origin) || !origin) {
      callback(null, true);
    } else {
      callback(new Error("Not allowed by CORS"));
    }
  },
methods: ["GET", "POST"], // Specify the allowed methods
allowedHeaders: ["Content-Type", "Authorization"], // Specify the allowed headers
};

// Apply the CORS middleware
app.use(cors(corsOptions));
app.use(express.json());

// Defines endpoint paths as constants to be able to only update the paths in one place if needed
const PATHS = {
  root: "/",
  register: "/register",
  login: "/login",
  treatments: "/treatments",
  bookTreatment: "/booktreatment",
  bookedTreatment: "/bookedtreatment",
  userInfo: "/userinfo"
}

// Start defining your routes here
app.get(PATHS.root, (_,res) => {
  res.send(listEndpoints(app.router));
});

// Log only the error type and message server-side; full error objects can contain user data
const logError = (context, error) => {
  // Duplicate key messages include the duplicated value (e.g. an email), so log only the field name
  const message = error?.code === 11000
    ? `duplicate key on ${Object.keys(error.keyPattern ?? {}).join(", ") || "unknown field"}`
    : error?.message ?? error;
  console.error(`${context}: ${error?.name ?? "Error"}: ${message}`);
};

// Validation errors without the submitted `value`, so passwords and other input aren't echoed back
const validationErrors = (result) => result.array().map(({ value, ...error }) => error);

const validatePhone = (phone) => /^[0-9]{10,15}$/.test(phone);

const UserSchema = new mongoose.Schema({
  firstName: {
    type: String,
    required: true,
    minlength: 2,
    maxlength: 30
  },
  lastName: {
    type: String, 
    required: true, 
    minlength: 2,
    maxlength: 30
  },
  email: {
    type: String, 
    required: true,
    unique: true 
  },
  mobilePhone: {
    type: String,
    required: true,
    unique: true,
    validate: {
      validator: validatePhone,
      message: 'Mobile phone must be a number'
    }
  },
  password: {
    type: String,
    required: true
  },
  accessToken: {
    type: String,
    default: () => crypto.randomBytes(128).toString("hex")
  },
 bookedTreatments: [
    {
      bookedDate: {
        type: Date,
        required: true
      }
    }
  ]
});

UserSchema.index({ email: 1, mobilePhone: 1}, {unique: true });

const User = mongoose.model("User", UserSchema);

const TreatmentSchema = new mongoose.Schema({
  name: {
    type: String,
  }
});


const Treatment = mongoose.model("Treatment", TreatmentSchema);

(async () => {
  try {
    const createTreatments = async () => {
      const treatments = [
        { name: 'Haircut' },
        { name: 'Hair Dye' },
        { name: 'Haircut and Dye' },
        { name: 'Hair Styling'},
      ];

      try {
        // Fetch all existing treatments from the database
        const existingTreatments = await Treatment.find();

        for (const treatmentData of treatments) {
          // Check if the treatment already exists in the fetched treatments
          const existingTreatment = existingTreatments.find(
            (treatment) => treatment.name === treatmentData.name
          );

          if (!existingTreatment) {
            const treatment = new Treatment(treatmentData);
            await treatment.save();
          }
        }
      } catch (error) {
      }
    };

    await createTreatments(); // Call the function to execute the logic
  } catch (error) {
    console.error("Error occurred", error);
  }
})();


const treatmentsRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limit each IP to 100 requests per window
});

// GET 
app.get(PATHS.treatments, treatmentsRateLimiter, async (_, res) => {
  try {
    const treatments = await Treatment.find(); // Retrieve all treatments
    res.status(200).json({
      success: true,
      treatments: treatments,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to retrieve treatments",
      error,
    });
  }
});

// Registration
app.post(PATHS.register,[
  // Validate first name
  body('firstName').isLength({ min: 2, max: 30 }).withMessage('First name must be between 2 and 30 characters'),
  // Validate last name
  body('lastName').isLength({ min:2, max: 30}).withMessage('Last name must be between 2 and 30 characters'),
  // Validate email
  body('email').isEmail().withMessage('Invalid email address').normalizeEmail(),
  // Validate mobile phone as a string that must match a certain pattern
  body('mobilePhone').isMobilePhone().withMessage('Invalid mobile phone number'),
  // Validate password length
  body('password').isLength({ min: 15, max: 20 }).withMessage('Password needs to be between 15 and 20 characters'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, errors: validationErrors(errors) });
  }

  const { firstName, lastName, email, mobilePhone, password } = req.body;
  
  try {
    const salt = bcrypt.genSaltSync(10); // The hashing algorithm will go through 10 rounds of iteration, making it more secure.
    // Do not store plaintext passwords
    const newUser = await new User({
      firstName, 
      lastName,
      email,
      mobilePhone,
      password: bcrypt.hashSync(password, salt)})
    .save();
    res.status(201).json({
      success: true,
      response: {
        firstName: newUser.firstName,
        lastName: newUser.lastName,
        email: newUser.email,
        mobilePhone: newUser.mobilePhone, 
        id: newUser._id,
        accessToken: newUser.accessToken
      }
    })
  } catch (e) {
    // Bad request. Only schema validation messages are returned; every other failure (including a
    // duplicate email or phone) gets the same generic message so it can't reveal which accounts exist
    if (e.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: "Could not create user",
        errors: Object.fromEntries(Object.entries(e.errors).map(([field, err]) => [field, err.message]))
      });
    }
    logError("Register failed", e);
    res.status(400).json({
      success: false,
      message: "Could not create user"
    });
  }
});

// Login rate limiter to protect database-backed authentication from abuse
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // limit each IP to 5 login requests per window
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many login attempts. Please try again later."
  }
});

// Login
app.post(PATHS.login, loginLimiter,[
  // Validate that the email is in a correct format
  body('email').isEmail().withMessage('Enter a valid email address'),
  // Validate that the password is not empty
  body('password').not().isEmpty().withMessage('Password cannot be empty'), 
], async (req, res) => {
  // Check for validation errors
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, errors: validationErrors(errors) });
  }
  const { email, password } = req.body;

  try {
    const user = await User.findOne({ email: { $eq: email } })
    if (user && bcrypt.compareSync(password, user.password)) {
      res.status(200).json({
        success: true,
        response: {
          firstName: user.firstName,
          lastName: user.lastName,
          email: user.email,
          mobilePhone: user.mobilePhone, 
          id: user._id,
          accessToken: user.accessToken
        }
      });
    } else {
      res.status(400).json({
        success: false,
        message: "Invalid login credentials"
      });
    }
  } catch (e) {
    logError("Login failed", e);
    res.status(500).json({
      success: false,
      message: "An error occurred while attempting to login"
    });
  }
});

// Authenticate the user
const authenticateUser = async (req, res, next) => {
  const accessToken = req.header("Authorization");
  try {
    const user = await User.findOne({accessToken: accessToken});
    if (user) {
      req.user = user; // Set the authenticated user object in the request
      next();
    } else {
      res.status(401).json({
        success: false,
        response: "Please log in",
        loggedOut: true
      })
    }
  } catch (e) {
    logError("Authentication failed", e);
    res.status(500).json({
      success: false,
      response: "Could not verify login"
    });
  }
}

const protectedRouteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limit each IP to 100 requests per windowMs
  standardHeaders: true,
  legacyHeaders: false
});

// Post the picked date
app.post(PATHS.bookTreatment, protectedRouteLimiter, authenticateUser, async (req, res) => {
  const { pickedDate } = req.body;
  const userId = req.user._id;

  try {
    // Find the user by ID
    const user = await User.findById(userId);

    if (!user) {
      res.status(404).json({
        success: false,
        message: "User not found",
      });
      return;
    }

    // Create a new booking object with the pickedDate
    const booking = {
      bookedDate: new Date(pickedDate),
    };

    // Add the booking to the user's bookedTreatments array
    user.bookedTreatments.push(booking);
    await user.save();

    res.status(200).json({
      success: true,
      message: "Treatment booked successfully",
      booking,
    });
  } catch (error) {
    logError("Booking failed", error);
    res.status(500).json({
      success: false,
      message: "Failed to book treatment"
    });
  }
});


// Get the booked treatments for a user
app.get(PATHS.bookedTreatment, protectedRouteLimiter, authenticateUser, async (req, res) => {
  try {
    const user = req.user;
    
    // Map over the bookedTreatments array and extract the date for each booking
    const bookedTreatments = user.bookedTreatments.map((booking) => {
      return {
        date: booking.bookedDate // Picked date
      };
    });

    res.status(200).json({
      success: true,
      message: "Booked treatments retrieved successfully",
      bookedTreatments: bookedTreatments,
    });
  } catch (error) {
    logError("Fetching booked treatments failed", error);
    res.status(500).json({
      success: false,
      message: "Failed to retrieve booked treatments"
    });
  }
});

// Authenticate the user and return the user info page
app.get(PATHS.userInfo, protectedRouteLimiter, authenticateUser, async (req, res) => {
  try {
    // Only return safe fields; never send the password hash or access token back to the client
    const { _id, firstName, lastName, email, mobilePhone, bookedTreatments } = req.user;
    const user = { _id, firstName, lastName, email, mobilePhone, bookedTreatments };
    const userInfo = "This is your user information";
    res.status(200).json({ success: true, message: userInfo, user });
  } catch (e) {
    logError("Fetching user info failed", e);
    res.status(500).json({
      success: false,
      message: "Failed to retrieve user information"
    });
  }
});

// Start the server
try {
  app.listen(port, () => {
    // Set the timezone to "Europe/London"
    moment.tz.setDefault('Europe/London');
    console.log(`Server running on http://localhost:${port}`);
  });
} catch (error) {
  console.error("Error occurred during server startup:", error);
}