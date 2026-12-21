import { useState, useCallback, useEffect, useMemo } from "react";

import API from "../api/axios";
import { useAuth } from "./useAuth";
import { FavoritesContext } from "./favorites-context";

export function FavoritesProvider({ children }) {
  const { user } = useAuth();

  const [favorites, setFavorites] = useState([]);
  const [loading, setLoading] = useState(false);

  const isCustomer = user?.role === "user";

  const fetchFavorites = useCallback(async () => {
    if (!isCustomer) {
      setFavorites([]);
      setLoading(false);
      return;
    }

    setLoading(true);

    try {
      const { data } = await API.get("/favorites");

      setFavorites(Array.isArray(data.favorites) ? data.favorites : []);
    } catch (error) {
      console.error(
        "Unable to load favorites:",
        error.response?.data?.message || error.message,
      );

      setFavorites([]);
    } finally {
      setLoading(false);
    }
  }, [isCustomer]);

  useEffect(() => {
    let isActive = true;

    const loadFavorites = async () => {
      if (!isCustomer) {
        setFavorites([]);
        setLoading(false);
        return;
      }

      setLoading(true);

      try {
        const { data } = await API.get("/favorites");

        if (isActive) {
          setFavorites(Array.isArray(data.favorites) ? data.favorites : []);
        }
      } catch (error) {
        if (isActive) {
          console.error(
            "Unable to load favorites:",
            error.response?.data?.message || error.message,
          );

          setFavorites([]);
        }
      } finally {
        if (isActive) {
          setLoading(false);
        }
      }
    };

    loadFavorites();

    return () => {
      isActive = false;
    };
  }, [isCustomer, user?.token]);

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
      isFavorite,
      addFavorite,
      removeFavorite,
      toggleFavorite,
      refreshFavorites: fetchFavorites,
    }),
    [
      favorites,
      loading,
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
