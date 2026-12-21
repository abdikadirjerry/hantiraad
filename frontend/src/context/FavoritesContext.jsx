import { useState, useCallback, useEffect, useMemo } from "react";

import API from "../api/axios";
import { useAuth } from "./useAuth";
import { FavoritesContext } from "./favorites-context";

export function FavoritesProvider({ children }) {
  const { user } = useAuth();

  const [favorites, setFavorites] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const isCustomer = user?.role === "user";
  const token = user?.token;

  const fetchFavorites = useCallback(async () => {
    if (!isCustomer || !token) {
      return false;
    }

    setLoading(true);
    setError("");

    try {
      const { data } = await API.get("/favorites");

      setFavorites(Array.isArray(data.favorites) ? data.favorites : []);

      return true;
    } catch (requestError) {
      console.error(
        "Unable to load favorites:",
        requestError.response?.data?.message || requestError.message,
      );

      setError(
        requestError.response?.data?.message ||
          "Favorites lama soo rari karin. Fadlan mar kale isku day.",
      );

      return false;
    } finally {
      setLoading(false);
    }
  }, [isCustomer, token]);

  useEffect(() => {
    let cancelled = false;

    const loadFavorites = async () => {
      if (!isCustomer || !token) {
        setFavorites([]);
        setError("");
        setLoading(false);
        return;
      }

      setLoading(true);
      setError("");

      try {
        const { data } = await API.get("/favorites");

        if (!cancelled) {
          setFavorites(Array.isArray(data.favorites) ? data.favorites : []);
        }
      } catch (requestError) {
        console.error(
          "Unable to load favorites:",
          requestError.response?.data?.message || requestError.message,
        );

        if (!cancelled) {
          setError(
            requestError.response?.data?.message ||
              "Favorites lama soo rari karin. Fadlan mar kale isku day.",
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    loadFavorites();

    return () => {
      cancelled = true;
    };
  }, [isCustomer, token]);

  const isFavorite = useCallback(
    (propertyId) => favorites.some((property) => property._id === propertyId),
    [favorites],
  );

  const addFavorite = useCallback(async (property) => {
    const propertyId = property?._id;

    if (!propertyId) {
      throw new Error("Property ID is missing.");
    }

    await API.post(`/favorites/${propertyId}`);

    setFavorites((currentFavorites) => {
      const alreadyExists = currentFavorites.some(
        (item) => item._id === propertyId,
      );

      if (alreadyExists) {
        return currentFavorites;
      }

      return [...currentFavorites, property];
    });
  }, []);

  const removeFavorite = useCallback(async (propertyId) => {
    if (!propertyId) {
      throw new Error("Property ID is missing.");
    }

    await API.delete(`/favorites/${propertyId}`);

    setFavorites((currentFavorites) =>
      currentFavorites.filter((property) => property._id !== propertyId),
    );
  }, []);

  const toggleFavorite = useCallback(
    async (property) => {
      const propertyId = property?._id;

      if (isFavorite(propertyId)) {
        await removeFavorite(propertyId);
        return false;
      }

      await addFavorite(property);
      return true;
    },
    [addFavorite, isFavorite, removeFavorite],
  );

  const value = useMemo(
    () => ({
      favorites,
      loading,
      error,
      isFavorite,
      addFavorite,
      removeFavorite,
      toggleFavorite,
      refreshFavorites: fetchFavorites,
    }),
    [
      favorites,
      loading,
      error,
      isFavorite,
      addFavorite,
      removeFavorite,
      toggleFavorite,
      fetchFavorites,
    ],
  );

  return (
    <FavoritesContext.Provider value={value}>
      {children}
    </FavoritesContext.Provider>
  );
}
