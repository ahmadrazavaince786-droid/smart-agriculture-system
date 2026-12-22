"""Legacy Streamlit launcher. Private records are served only by Django."""
import streamlit as st

st.title("AgriSmart")
st.link_button("Open your private farm account", "http://127.0.0.1:8520/login/")
