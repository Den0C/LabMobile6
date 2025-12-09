// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getDatabase } from 'firebase/database';
import { initializeAuth, getReactNativePersistence } from 'firebase/auth';
import ReactNativeAsyncStorage from '@react-native-async-storage/async-storage';
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyBmRHYBEWzk8Shjk8GvsF6_A_A6iarJPWI",
  authDomain: "lab3-vibration-detector.firebaseapp.com",
  databaseURL: "https://lab3-vibration-detector-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "lab3-vibration-detector",
  storageBucket: "lab3-vibration-detector.firebasestorage.app",
  messagingSenderId: "466172124267",
  appId: "1:466172124267:web:dcae46cab9fad1c646252e"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// 2. Ініціалізація Auth (СПЕЦІАЛЬНО ДЛЯ REACT NATIVE)
// Це виправляє помилку конфігурації, бо ми явно вказуємо, де зберігати сесію
const auth = initializeAuth(app, {
  persistence: getReactNativePersistence(ReactNativeAsyncStorage)
});

// 3. Ініціалізація БД
const database = getDatabase(app);

export { database, auth };